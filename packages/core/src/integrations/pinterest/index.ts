import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonRecord = Record<string, unknown>
type PinterestMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://api.pinterest.com/v5'
const MUTATION_METHODS = new Set(['POST', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function accessToken(auth: unknown): string {
  return oauthAccessToken(auth, 'Pinterest OAuth access token')
}

function safeJsonParse(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = safeJsonParse(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const body: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    body[key] = value
  }
  return body
}

function maybeString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function listValue(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const parsed = trimmed.startsWith('[') ? safeJsonParse(trimmed) : undefined
    if (Array.isArray(parsed)) return parsed.map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  return undefined
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value.trim())
}

function cleanPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Pinterest API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Pinterest API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const withoutVersion = withoutBase.replace(/^\/?v5(\/|$)/, '/')
  return withoutVersion.startsWith('/') ? withoutVersion : `/${withoutVersion}`
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${cleanPath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) url.searchParams.set(key, value.map(String).join(','))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function pinterestRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: PinterestMethod
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken(auth)}`,
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(appendQuery(path, options.query), init)
  const text = await response.text()
  const data = safeJsonParse(text)
  if (!response.ok) {
    const detail = isRecord(data)
      ? data.message || data.error || data.code || data
      : text || response.statusText
    throw new Error(`Pinterest API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || data === undefined) return { success: true, status: response.status } as T
  return data as T
}

function paginationQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    bookmark: props.bookmark,
    page_size: props.pageSize,
  })
}

function adAccountQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    ad_account_id: props.adAccountId,
  })
}

function pinBody(props: JsonRecord, mediaSource: JsonRecord): JsonRecord {
  return cleanObject({
    board_id: props.boardId,
    board_section_id: props.boardSectionId,
    title: props.title,
    description: props.description,
    link: props.link,
    alt_text: props.altText,
    dominant_color: props.dominantColor,
    parent_pin_id: props.parentPinId,
    media_source: mediaSource,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  })
}

function extractItems(result: unknown): JsonRecord[] {
  if (isRecord(result) && Array.isArray(result.items)) return result.items.filter(isRecord)
  if (Array.isArray(result)) return result.filter(isRecord)
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const id = item.id ?? item.pin_id ?? item.media_id ?? item.campaign_id ?? item.token ?? item.username
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function fingerprint(value: unknown): string {
  return JSON.stringify(value)
}

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

const pinterestOAuth = PieceAuth.OAuth2({
  displayName: 'Pinterest OAuth',
  description: 'Connect Pinterest API v5 with board, pin, media, analytics, and ads scopes approved for your app.',
  required: true,
  authUrl: 'https://www.pinterest.com/oauth/',
  tokenUrl: 'https://api.pinterest.com/v5/oauth/token',
  scope: [
    'user_accounts:read',
    'boards:read',
    'boards:read_secret',
    'boards:write',
    'pins:read',
    'pins:read_secret',
    'pins:write',
    'ads:read',
    'ads:write',
  ],
})
;(pinterestOAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'

const pageProps = {
  bookmark: Property.ShortText({ displayName: 'Bookmark', description: 'Pagination bookmark from the previous response.', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
}

const adAccountIdProp = Property.ShortText({ displayName: 'Ad Account ID', required: false })
const requiredAdAccountIdProp = Property.ShortText({ displayName: 'Ad Account ID', required: true })
const boardIdProp = Property.ShortText({ displayName: 'Board ID', required: true })
const sectionIdProp = Property.ShortText({ displayName: 'Section ID', required: true })
const pinIdProp = Property.ShortText({ displayName: 'Pin ID', required: true })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional official Pinterest API fields to merge into the request body.', required: false })

const privacyProp = Property.StaticDropdown({
  displayName: 'Privacy',
  required: false,
  options: {
    options: [
      { label: 'Public', value: 'PUBLIC' },
      { label: 'Protected', value: 'PROTECTED' },
      { label: 'Secret', value: 'SECRET' },
    ],
  },
})

const getUserAccountAction = createAction({
  name: 'get_user_account',
  displayName: 'Get User Account',
  description: 'Get the connected Pinterest user account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pinterestRequest(context.auth, '/user_account')
  },
})

const getUserAccountAnalyticsAction = createAction({
  name: 'get_user_account_analytics',
  displayName: 'Get User Account Analytics',
  description: 'Get Pinterest user account analytics for a date range.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    fromClaimedContent: Property.StaticDropdown({
      displayName: 'From Claimed Content',
      required: false,
      options: { options: [{ label: 'Both', value: 'BOTH' }, { label: 'Claimed Only', value: 'CLAIMED_ONLY' }, { label: 'Not Claimed Only', value: 'NOT_CLAIMED_ONLY' }] },
    }),
    pinFormat: Property.ShortText({ displayName: 'Pin Format', description: 'Optional comma-separated Pinterest pin formats.', required: false }),
    appTypes: Property.ShortText({ displayName: 'App Types', description: 'Optional comma-separated app types.', required: false }),
    metricTypes: Property.ShortText({ displayName: 'Metric Types', description: 'Optional comma-separated metrics.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/user_account/analytics', {
      query: cleanObject({
        start_date: props.startDate,
        end_date: props.endDate,
        from_claimed_content: props.fromClaimedContent,
        pin_format: props.pinFormat,
        app_types: listValue(props.appTypes),
        metric_types: listValue(props.metricTypes),
      }),
    })
  },
})

function topPinsAnalyticsProps(video = false) {
  return {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    sortBy: Property.ShortText({ displayName: 'Sort By', description: video ? 'Pinterest TopVideoPinsSortBy value.' : 'Pinterest TopPinsSortBy value.', required: true }),
    fromClaimedContent: Property.StaticDropdown({
      displayName: 'From Claimed Content',
      required: false,
      options: { options: [{ label: 'Other', value: 'OTHER' }, { label: 'Claimed', value: 'CLAIMED' }, { label: 'Both', value: 'BOTH' }] },
    }),
    pinFormat: Property.ShortText({ displayName: 'Pin Format', required: false }),
    appTypes: Property.ShortText({ displayName: 'App Types', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
    metricTypes: Property.ShortText({ displayName: 'Metric Types', description: 'Optional comma-separated metrics.', required: false }),
    numberOfPins: Property.Number({ displayName: 'Number Of Pins', required: false, defaultValue: 10 }),
    createdInLastDays: Property.Number({ displayName: 'Created In Last Days', description: 'Pinterest currently accepts 30.', required: false }),
    adAccountId: adAccountIdProp,
  }
}

function topPinsAnalyticsQuery(props: JsonRecord): JsonRecord {
  return cleanObject({
    start_date: props.startDate,
    end_date: props.endDate,
    sort_by: props.sortBy,
    from_claimed_content: props.fromClaimedContent,
    pin_format: props.pinFormat,
    app_types: props.appTypes,
    content_type: props.contentType,
    source: props.source,
    metric_types: listValue(props.metricTypes),
    num_of_pins: props.numberOfPins,
    created_in_last_n_days: props.createdInLastDays,
    ...adAccountQuery(props),
  })
}

const getTopPinsAnalyticsAction = createAction({
  name: 'get_top_pins_analytics',
  displayName: 'Get Top Pins Analytics',
  description: 'Get top Pinterest Pin analytics for the connected account.',
  requireAuth: true,
  props: topPinsAnalyticsProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/user_account/analytics/top_pins', {
      query: topPinsAnalyticsQuery(props),
    })
  },
})

const getTopVideoPinsAnalyticsAction = createAction({
  name: 'get_top_video_pins_analytics',
  displayName: 'Get Top Video Pins Analytics',
  description: 'Get top Pinterest video Pin analytics for the connected account.',
  requireAuth: true,
  props: topPinsAnalyticsProps(true),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/user_account/analytics/top_video_pins', {
      query: topPinsAnalyticsQuery(props),
    })
  },
})

const listBoardsAction = createAction({
  name: 'list_boards',
  displayName: 'List Boards',
  description: 'List Pinterest boards for the connected account.',
  requireAuth: true,
  props: {
    adAccountId: adAccountIdProp,
    privacy: Property.StaticDropdown({
      displayName: 'Privacy Filter',
      required: false,
      options: {
        options: [
          { label: 'All', value: 'ALL' },
          { label: 'Public', value: 'PUBLIC' },
          { label: 'Protected', value: 'PROTECTED' },
          { label: 'Secret', value: 'SECRET' },
          { label: 'Public And Secret', value: 'PUBLIC_AND_SECRET' },
        ],
      },
    }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/boards', {
      query: cleanObject({
        ...adAccountQuery(props),
        privacy: props.privacy,
        ...paginationQuery(props),
      }),
    })
  },
})

const searchBoardsAction = createAction({
  name: 'search_boards',
  displayName: 'Search Boards',
  description: 'Search Pinterest boards visible to the connected account.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    adAccountId: adAccountIdProp,
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/search/boards', {
      query: cleanObject({
        ...adAccountQuery(props),
        query: props.query,
        ...paginationQuery(props),
      }),
    })
  },
})

const getBoardAction = createAction({
  name: 'get_board',
  displayName: 'Get Board',
  description: 'Get a Pinterest board by ID.',
  requireAuth: true,
  props: { boardId: boardIdProp, adAccountId: adAccountIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}`, { query: adAccountQuery(props) })
  },
})

const createBoardAction = createAction({
  name: 'create_board',
  displayName: 'Create Board',
  description: 'Create a Pinterest board.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    privacy: privacyProp,
    isAdsOnly: Property.Checkbox({ displayName: 'Ads Only Board', required: false, defaultValue: false }),
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/boards', {
      method: 'POST',
      query: adAccountQuery(props),
      body: cleanObject({
        name: props.name,
        description: props.description,
        privacy: props.privacy,
        is_ads_only: props.isAdsOnly,
      }),
    })
  },
})

const updateBoardAction = createAction({
  name: 'update_board',
  displayName: 'Update Board',
  description: 'Update a Pinterest board name, description, or privacy.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    privacy: privacyProp,
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}`, {
      method: 'PATCH',
      query: adAccountQuery(props),
      body: cleanObject({
        name: props.name,
        description: props.description,
        privacy: props.privacy,
      }),
    })
  },
})

const deleteBoardAction = createAction({
  name: 'delete_board',
  displayName: 'Delete Board',
  description: 'Delete a Pinterest board by ID.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    adAccountId: adAccountIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete a Pinterest board.')
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}`, {
      method: 'DELETE',
      query: adAccountQuery(props),
    })
  },
})

const listBoardPinsAction = createAction({
  name: 'list_board_pins',
  displayName: 'List Board Pins',
  description: 'List Pins on a Pinterest board.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    adAccountId: adAccountIdProp,
    pinMetrics: Property.Checkbox({ displayName: 'Include Pin Metrics', required: false, defaultValue: false }),
    creativeTypes: Property.ShortText({ displayName: 'Creative Types', description: 'Optional comma-separated creative types.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/pins`, {
      query: cleanObject({
        ...adAccountQuery(props),
        pin_metrics: props.pinMetrics,
        creative_types: listValue(props.creativeTypes),
        ...paginationQuery(props),
      }),
    })
  },
})

const listBoardSectionsAction = createAction({
  name: 'list_board_sections',
  displayName: 'List Board Sections',
  description: 'List sections on a Pinterest board.',
  requireAuth: true,
  props: { boardId: boardIdProp, adAccountId: adAccountIdProp, ...pageProps },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/sections`, {
      query: cleanObject({ ...adAccountQuery(props), ...paginationQuery(props) }),
    })
  },
})

const createBoardSectionAction = createAction({
  name: 'create_board_section',
  displayName: 'Create Board Section',
  description: 'Create a section on a Pinterest board.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/sections`, {
      method: 'POST',
      query: adAccountQuery(props),
      body: { name: props.name },
    })
  },
})

const updateBoardSectionAction = createAction({
  name: 'update_board_section',
  displayName: 'Update Board Section',
  description: 'Update a Pinterest board section name.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    sectionId: sectionIdProp,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/sections/${encodeSegment(String(props.sectionId))}`, {
      method: 'PATCH',
      query: adAccountQuery(props),
      body: { name: props.name },
    })
  },
})

const deleteBoardSectionAction = createAction({
  name: 'delete_board_section',
  displayName: 'Delete Board Section',
  description: 'Delete a Pinterest board section.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    sectionId: sectionIdProp,
    adAccountId: adAccountIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete a Pinterest board section.')
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/sections/${encodeSegment(String(props.sectionId))}`, {
      method: 'DELETE',
      query: adAccountQuery(props),
    })
  },
})

const listSectionPinsAction = createAction({
  name: 'list_section_pins',
  displayName: 'List Section Pins',
  description: 'List Pins on a Pinterest board section.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    sectionId: sectionIdProp,
    adAccountId: adAccountIdProp,
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/sections/${encodeSegment(String(props.sectionId))}/pins`, {
      query: cleanObject({ ...adAccountQuery(props), ...paginationQuery(props) }),
    })
  },
})

const listFollowersAction = createAction({
  name: 'list_followers',
  displayName: 'List Followers',
  description: 'List followers for the connected Pinterest account.',
  requireAuth: true,
  props: { ...pageProps },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/user_account/followers', { query: paginationQuery(props) })
  },
})

const listFollowingAction = createAction({
  name: 'list_following',
  displayName: 'List Following',
  description: 'List accounts followed by the connected Pinterest account.',
  requireAuth: true,
  props: {
    adAccountId: adAccountIdProp,
    explicitFollowing: Property.Checkbox({ displayName: 'Explicit Following Only', required: false, defaultValue: false }),
    feedType: Property.ShortText({ displayName: 'Feed Type', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/user_account/following', {
      query: cleanObject({
        ...adAccountQuery(props),
        explicit_following: props.explicitFollowing,
        feed_type: props.feedType,
        ...paginationQuery(props),
      }),
    })
  },
})

const listFollowingBoardsAction = createAction({
  name: 'list_following_boards',
  displayName: 'List Following Boards',
  description: 'List boards followed by the connected Pinterest account.',
  requireAuth: true,
  props: {
    adAccountId: adAccountIdProp,
    explicitFollowing: Property.Checkbox({ displayName: 'Explicit Following Only', required: false, defaultValue: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/user_account/following/boards', {
      query: cleanObject({
        ...adAccountQuery(props),
        explicit_following: props.explicitFollowing,
        ...paginationQuery(props),
      }),
    })
  },
})

const listPinsAction = createAction({
  name: 'list_pins',
  displayName: 'List Pins',
  description: 'List Pins for the connected account.',
  requireAuth: true,
  props: {
    adAccountId: adAccountIdProp,
    pinFilter: Property.StaticDropdown({
      displayName: 'Pin Filter',
      required: false,
      options: {
        options: [
          { label: 'Exclude Native', value: 'exclude_native' },
          { label: 'Exclude Repins', value: 'exclude_repins' },
          { label: 'Has Been Promoted', value: 'has_been_promoted' },
        ],
      },
    }),
    pinMetrics: Property.Checkbox({ displayName: 'Include Pin Metrics', required: false, defaultValue: false }),
    includeProtectedPins: Property.Checkbox({ displayName: 'Include Protected Pins', required: false, defaultValue: false }),
    creativeTypes: Property.ShortText({ displayName: 'Creative Types', description: 'Optional comma-separated creative types.', required: false }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/pins', {
      query: cleanObject({
        ...adAccountQuery(props),
        pin_filter: props.pinFilter,
        pin_metrics: props.pinMetrics,
        include_protected_pins: props.includeProtectedPins,
        creative_types: listValue(props.creativeTypes),
        ...paginationQuery(props),
      }),
    })
  },
})

const searchPinsAction = createAction({
  name: 'search_pins',
  displayName: 'Search Pins',
  description: 'Search Pinterest Pins visible to the connected account.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    adAccountId: adAccountIdProp,
    bookmark: Property.ShortText({ displayName: 'Bookmark', description: 'Pagination bookmark from the previous response.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/search/pins', {
      query: cleanObject({
        ...adAccountQuery(props),
        query: props.query,
        bookmark: props.bookmark,
      }),
    })
  },
})

const getPinAction = createAction({
  name: 'get_pin',
  displayName: 'Get Pin',
  description: 'Get a Pinterest Pin by ID.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    adAccountId: adAccountIdProp,
    pinMetrics: Property.Checkbox({ displayName: 'Include Pin Metrics', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}`, {
      query: cleanObject({ ...adAccountQuery(props), pin_metrics: props.pinMetrics }),
    })
  },
})

const createImagePinFromUrlAction = createAction({
  name: 'create_image_pin_from_url',
  displayName: 'Create Image Pin From URL',
  description: 'Create a Pinterest image Pin from a publicly reachable image URL.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    imageUrl: Property.LongText({ displayName: 'Image URL', required: true }),
    boardSectionId: Property.ShortText({ displayName: 'Board Section ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    link: Property.ShortText({ displayName: 'Destination Link', required: false }),
    altText: Property.LongText({ displayName: 'Alt Text', required: false }),
    dominantColor: Property.ShortText({ displayName: 'Dominant Color', description: 'Hex color such as #6E7874.', required: false }),
    parentPinId: Property.ShortText({ displayName: 'Parent Pin ID', required: false }),
    adAccountId: adAccountIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/pins', {
      method: 'POST',
      query: adAccountQuery(props),
      body: pinBody(props, {
        source_type: 'image_url',
        url: props.imageUrl,
      }),
    })
  },
})

const createVideoPinFromMediaIdAction = createAction({
  name: 'create_video_pin_from_media_id',
  displayName: 'Create Video Pin From Media ID',
  description: 'Create a Pinterest video Pin from a media upload ID returned by Register Media Upload.',
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    boardSectionId: Property.ShortText({ displayName: 'Board Section ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    link: Property.ShortText({ displayName: 'Destination Link', required: false }),
    altText: Property.LongText({ displayName: 'Alt Text', required: false }),
    coverImageUrl: Property.LongText({ displayName: 'Cover Image URL', required: false }),
    coverImageKeyFrameTime: Property.Number({ displayName: 'Cover Keyframe Time Seconds', required: false }),
    adAccountId: adAccountIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/pins', {
      method: 'POST',
      query: adAccountQuery(props),
      body: pinBody(props, cleanObject({
        source_type: 'video_id',
        media_id: props.mediaId,
        cover_image_url: props.coverImageUrl,
        cover_image_key_frame_time: props.coverImageKeyFrameTime,
      })),
    })
  },
})

const createPinAction = createAction({
  name: 'create_pin',
  displayName: 'Create Pin',
  description: 'Create a Pinterest Pin with an official PinCreate JSON body.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'PinCreate Body', required: true }),
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/pins', {
      method: 'POST',
      query: adAccountQuery(props),
      body: jsonObject(props.body, 'PinCreate Body'),
    })
  },
})

const savePinAction = createAction({
  name: 'save_pin',
  displayName: 'Save Pin',
  description: 'Save an existing Pinterest Pin to one of the connected account boards.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    boardId: boardIdProp,
    boardSectionId: Property.ShortText({ displayName: 'Board Section ID', required: false }),
    adAccountId: adAccountIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}/save`, {
      method: 'POST',
      query: adAccountQuery(props),
      body: cleanObject({
        board_id: props.boardId,
        board_section_id: props.boardSectionId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const updatePinAction = createAction({
  name: 'update_pin',
  displayName: 'Update Pin',
  description: 'Update a Pinterest Pin fields or move it to another board/section.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    boardSectionId: Property.ShortText({ displayName: 'Board Section ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    link: Property.ShortText({ displayName: 'Destination Link', required: false }),
    altText: Property.LongText({ displayName: 'Alt Text', required: false }),
    adAccountId: adAccountIdProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}`, {
      method: 'PATCH',
      query: adAccountQuery(props),
      body: cleanObject({
        board_id: props.boardId,
        board_section_id: props.boardSectionId,
        title: props.title,
        description: props.description,
        link: props.link,
        alt_text: props.altText,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const deletePinAction = createAction({
  name: 'delete_pin',
  displayName: 'Delete Pin',
  description: 'Delete a Pinterest Pin by ID.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    adAccountId: adAccountIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete a Pinterest Pin.')
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}`, {
      method: 'DELETE',
      query: adAccountQuery(props),
    })
  },
})

const getMultiPinAnalyticsAction = createAction({
  name: 'get_multi_pin_analytics',
  displayName: 'Get Multiple Pin Analytics',
  description: 'Get analytics for multiple Pinterest Pins in one request.',
  requireAuth: true,
  props: {
    pinIds: Property.ShortText({ displayName: 'Pin IDs', description: 'Comma-separated Pin IDs, up to 100.', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    metricTypes: Property.ShortText({ displayName: 'Metric Types', description: 'Comma-separated metrics.', required: true }),
    appTypes: Property.ShortText({ displayName: 'App Types', required: false }),
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/pins/analytics', {
      query: cleanObject({
        ...adAccountQuery(props),
        pin_ids: listValue(props.pinIds),
        start_date: props.startDate,
        end_date: props.endDate,
        metric_types: listValue(props.metricTypes),
        app_types: props.appTypes,
      }),
    })
  },
})

const getPinAnalyticsAction = createAction({
  name: 'get_pin_analytics',
  displayName: 'Get Pin Analytics',
  description: 'Get analytics for a Pinterest Pin.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    appTypes: Property.ShortText({ displayName: 'App Types', required: false }),
    metricTypes: Property.ShortText({ displayName: 'Metric Types', description: 'Optional comma-separated metrics.', required: false }),
    splitField: Property.ShortText({ displayName: 'Split Field', required: false }),
    adAccountId: adAccountIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}/analytics`, {
      query: cleanObject({
        ...adAccountQuery(props),
        start_date: props.startDate,
        end_date: props.endDate,
        app_types: listValue(props.appTypes),
        metric_types: listValue(props.metricTypes),
        split_field: props.splitField,
      }),
    })
  },
})

const listPinProductTagsAction = createAction({
  name: 'list_pin_product_tags',
  displayName: 'List Pin Product Tags',
  description: 'List product tags on a Pinterest Pin.',
  requireAuth: true,
  props: { pinId: pinIdProp },
  async run(context) {
    const { pinId } = context.propsValue as { pinId: string }
    return pinterestRequest(context.auth, `/pins/${encodeSegment(pinId)}/product_tags`)
  },
})

const addPinProductTagsAction = createAction({
  name: 'add_pin_product_tags',
  displayName: 'Add Pin Product Tags',
  description: 'Add product tags to a Pinterest Pin with the official bulk-add request body.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    body: Property.Json({ displayName: 'Product Tags Bulk Add Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}/product_tags`, {
      method: 'POST',
      body: jsonObject(props.body, 'Product Tags Bulk Add Body'),
    })
  },
})

const deletePinProductTagsAction = createAction({
  name: 'delete_pin_product_tags',
  displayName: 'Delete Pin Product Tags',
  description: 'Delete product tags from a Pinterest Pin with the official bulk-delete request body.',
  requireAuth: true,
  props: {
    pinId: pinIdProp,
    body: Property.Json({ displayName: 'Product Tags Bulk Delete Body', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirmDelete, 'Confirm Delete must be checked to delete Pinterest product tags.')
    return pinterestRequest(context.auth, `/pins/${encodeSegment(String(props.pinId))}/product_tags/bulk-delete`, {
      method: 'POST',
      body: jsonObject(props.body, 'Product Tags Bulk Delete Body'),
    })
  },
})

const registerMediaUploadAction = createAction({
  name: 'register_media_upload',
  displayName: 'Register Media Upload',
  description: 'Register a Pinterest media upload and return upload parameters for video media.',
  requireAuth: true,
  props: {
    mediaType: Property.StaticDropdown({
      displayName: 'Media Type',
      required: true,
      defaultValue: 'video',
      options: { options: [{ label: 'Video', value: 'video' }, { label: 'Image', value: 'image' }] },
    }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/media', {
      method: 'POST',
      body: cleanObject({
        media_type: props.mediaType,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const getMediaUploadAction = createAction({
  name: 'get_media_upload',
  displayName: 'Get Media Upload',
  description: 'Get Pinterest media upload details by media ID.',
  requireAuth: true,
  props: { mediaId: Property.ShortText({ displayName: 'Media ID', required: true }) },
  async run(context) {
    const { mediaId } = context.propsValue as { mediaId: string }
    return pinterestRequest(context.auth, `/media/${encodeSegment(mediaId)}`)
  },
})

const listMediaUploadsAction = createAction({
  name: 'list_media_uploads',
  displayName: 'List Media Uploads',
  description: 'List Pinterest media uploads.',
  requireAuth: true,
  props: { ...pageProps },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/media', { query: paginationQuery(props) })
  },
})

const listAdAccountsAction = createAction({
  name: 'list_ad_accounts',
  displayName: 'List Ad Accounts',
  description: 'List Pinterest ad accounts available to the connected account.',
  requireAuth: true,
  props: { ...pageProps },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, '/ad_accounts', { query: paginationQuery(props) })
  },
})

const getAdAccountAnalyticsAction = createAction({
  name: 'get_ad_account_analytics',
  displayName: 'Get Ad Account Analytics',
  description: 'Get Pinterest ad account analytics.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    columns: Property.ShortText({ displayName: 'Columns', description: 'Comma-separated reporting columns.', required: true }),
    granularity: Property.StaticDropdown({
      displayName: 'Granularity',
      required: false,
      options: { options: [{ label: 'Total', value: 'TOTAL' }, { label: 'Day', value: 'DAY' }, { label: 'Hour', value: 'HOUR' }] },
    }),
    clickWindowDays: Property.Number({ displayName: 'Click Window Days', required: false }),
    engagementWindowDays: Property.Number({ displayName: 'Engagement Window Days', required: false }),
    viewWindowDays: Property.Number({ displayName: 'View Window Days', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/analytics`, {
      query: cleanObject({
        start_date: props.startDate,
        end_date: props.endDate,
        columns: listValue(props.columns),
        granularity: props.granularity,
        click_window_days: props.clickWindowDays,
        engagement_window_days: props.engagementWindowDays,
        view_window_days: props.viewWindowDays,
      }),
    })
  },
})

function adsListProps() {
  return {
    adAccountId: requiredAdAccountIdProp,
    entityStatuses: Property.ShortText({ displayName: 'Entity Statuses', description: 'Optional comma-separated statuses.', required: false }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'ASCENDING' }, { label: 'Descending', value: 'DESCENDING' }] },
    }),
    ...pageProps,
  }
}

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Pinterest campaigns for an ad account.',
  requireAuth: true,
  props: {
    ...adsListProps(),
    campaignIds: Property.ShortText({ displayName: 'Campaign IDs', description: 'Optional comma-separated campaign IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/campaigns`, {
      query: cleanObject({
        campaign_ids: listValue(props.campaignIds),
        entity_statuses: listValue(props.entityStatuses),
        order: props.order,
        ...paginationQuery(props),
      }),
    })
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get a Pinterest campaign by ID.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { adAccountId, campaignId } = context.propsValue as { adAccountId: string; campaignId: string }
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(adAccountId)}/campaigns/${encodeSegment(campaignId)}`)
  },
})

const createCampaignsAction = createAction({
  name: 'create_campaigns',
  displayName: 'Create Campaigns',
  description: 'Create one or more Pinterest campaigns with an official request body.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    body: Property.Json({ displayName: 'Campaign Create Body', description: 'Official Pinterest campaign create body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/campaigns`, {
      method: 'POST',
      body: jsonObject(props.body, 'Campaign Create Body'),
    })
  },
})

const updateCampaignsAction = createAction({
  name: 'update_campaigns',
  displayName: 'Update Campaigns',
  description: 'Update Pinterest campaigns with an official request body.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    body: Property.Json({ displayName: 'Campaign Update Body', description: 'Official Pinterest campaign update body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/campaigns`, {
      method: 'PATCH',
      body: jsonObject(props.body, 'Campaign Update Body'),
    })
  },
})

const listAdGroupsAction = createAction({
  name: 'list_ad_groups',
  displayName: 'List Ad Groups',
  description: 'List Pinterest ad groups for an ad account.',
  requireAuth: true,
  props: adsListProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/ad_groups`, {
      query: cleanObject({
        entity_statuses: listValue(props.entityStatuses),
        order: props.order,
        ...paginationQuery(props),
      }),
    })
  },
})

const listAdsAction = createAction({
  name: 'list_ads',
  displayName: 'List Ads',
  description: 'List Pinterest ads for an ad account.',
  requireAuth: true,
  props: adsListProps(),
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/ads`, {
      query: cleanObject({
        entity_statuses: listValue(props.entityStatuses),
        order: props.order,
        ...paginationQuery(props),
      }),
    })
  },
})

const getAdAction = createAction({
  name: 'get_ad',
  displayName: 'Get Ad',
  description: 'Get a Pinterest ad by ID.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    adId: Property.ShortText({ displayName: 'Ad ID', required: true }),
  },
  async run(context) {
    const { adAccountId, adId } = context.propsValue as { adAccountId: string; adId: string }
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(adAccountId)}/ads/${encodeSegment(adId)}`)
  },
})

const getCampaignAnalyticsAction = createAction({
  name: 'get_campaign_analytics',
  displayName: 'Get Campaign Analytics',
  description: 'Get analytics for Pinterest campaigns.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    campaignIds: Property.ShortText({ displayName: 'Campaign IDs', description: 'Comma-separated campaign IDs.', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', required: true }),
    columns: Property.ShortText({ displayName: 'Columns', description: 'Comma-separated reporting columns.', required: true }),
    granularity: Property.StaticDropdown({
      displayName: 'Granularity',
      required: false,
      options: { options: [{ label: 'Total', value: 'TOTAL' }, { label: 'Day', value: 'DAY' }, { label: 'Hour', value: 'HOUR' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/campaigns/analytics`, {
      query: cleanObject({
        campaign_ids: listValue(props.campaignIds),
        start_date: props.startDate,
        end_date: props.endDate,
        columns: listValue(props.columns),
        granularity: props.granularity,
      }),
    })
  },
})

const createAsyncReportAction = createAction({
  name: 'create_async_report',
  displayName: 'Create Async Report',
  description: 'Create a Pinterest async analytics report request.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    body: Property.Json({ displayName: 'Report Request Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(String(props.adAccountId))}/reports`, {
      method: 'POST',
      body: jsonObject(props.body, 'Report Request Body'),
    })
  },
})

const getAsyncReportAction = createAction({
  name: 'get_async_report',
  displayName: 'Get Async Report',
  description: 'Get a Pinterest async analytics report by token.',
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    token: Property.ShortText({ displayName: 'Report Token', required: true }),
  },
  async run(context) {
    const { adAccountId, token } = context.propsValue as { adAccountId: string; token: string }
    return pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(adAccountId)}/reports`, {
      query: { token },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Pinterest API v5 endpoint under api.pinterest.com/v5.',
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
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Pinterest API v5 path, for example /pins.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for POST, PATCH, and DELETE calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as PinterestMethod
    if (MUTATION_METHODS.has(method)) {
      requireConfirmation(props.confirmMutation, 'Confirm Mutation must be checked for non-GET Pinterest API calls.')
    }
    return pinterestRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

const newBoardTrigger = createTrigger({
  name: 'new_board',
  displayName: 'New Board',
  description: 'Triggers when a new board appears for the connected Pinterest account.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    adAccountId: adAccountIdProp,
    privacy: Property.StaticDropdown({
      displayName: 'Privacy Filter',
      required: false,
      options: {
        options: [
          { label: 'All', value: 'ALL' },
          { label: 'Public', value: 'PUBLIC' },
          { label: 'Protected', value: 'PROTECTED' },
          { label: 'Secret', value: 'SECRET' },
          { label: 'Public And Secret', value: 'PUBLIC_AND_SECRET' },
        ],
      },
    }),
  },
  sampleData: {
    id: '1234567890',
    name: 'New board',
    privacy: 'PUBLIC',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const result = await pinterestRequest(context.auth, '/boards', {
      query: cleanObject({ ...adAccountQuery(props), privacy: props.privacy, page_size: 25 }),
    })
    await context.store.put('seenBoardIds', extractItems(result).map(itemId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.delete('seenBoardIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const seen = new Set((await context.store.get<string[]>('seenBoardIds')) ?? [])
    const result = await pinterestRequest(context.auth, '/boards', {
      query: cleanObject({ ...adAccountQuery(props), privacy: props.privacy, page_size: 25 }),
    })
    const items = extractItems(result)
    const nextIds = items.map(itemId).filter(Boolean) as string[]
    await context.store.put('seenBoardIds', Array.from(new Set([...nextIds, ...seen])).slice(0, 500))
    return items.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
  },
})

const newFollowerTrigger = createTrigger({
  name: 'new_follower',
  displayName: 'New Follower',
  description: 'Triggers when a new follower appears for the connected Pinterest account.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    username: 'pinterest_user',
    profile_url: 'https://www.pinterest.com/pinterest_user/',
  },
  async onEnable(context) {
    const result = await pinterestRequest(context.auth, '/user_account/followers', {
      query: { page_size: 25 },
    })
    await context.store.put('seenFollowerIds', extractItems(result).map(itemId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.delete('seenFollowerIds')
  },
  async run(context) {
    const seen = new Set((await context.store.get<string[]>('seenFollowerIds')) ?? [])
    const result = await pinterestRequest(context.auth, '/user_account/followers', {
      query: { page_size: 25 },
    })
    const items = extractItems(result)
    const nextIds = items.map(itemId).filter(Boolean) as string[]
    await context.store.put('seenFollowerIds', Array.from(new Set([...nextIds, ...seen])).slice(0, 500))
    return items.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
  },
})

const newPinTrigger = createTrigger({
  name: 'new_pin',
  displayName: 'New Pin',
  description: 'Triggers when a new Pin appears in the connected account Pin list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    adAccountId: adAccountIdProp,
    pinMetrics: Property.Checkbox({ displayName: 'Include Pin Metrics', required: false, defaultValue: false }),
  },
  sampleData: {
    id: '1234567890',
    title: 'New Pin',
    link: 'https://example.com',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const result = await pinterestRequest(context.auth, '/pins', {
      query: cleanObject({ ...adAccountQuery(props), pin_metrics: props.pinMetrics, page_size: 25 }),
    })
    await context.store.put('seenPinIds', extractItems(result).map(itemId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.delete('seenPinIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const seen = new Set((await context.store.get<string[]>('seenPinIds')) ?? [])
    const result = await pinterestRequest(context.auth, '/pins', {
      query: cleanObject({ ...adAccountQuery(props), pin_metrics: props.pinMetrics, page_size: 25 }),
    })
    const items = extractItems(result)
    const nextIds = items.map(itemId).filter(Boolean) as string[]
    await context.store.put('seenPinIds', Array.from(new Set([...nextIds, ...seen])).slice(0, 500))
    return items.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
  },
})

const newBoardPinTrigger = createTrigger({
  name: 'new_board_pin',
  displayName: 'New Board Pin',
  description: 'Triggers when a new Pin appears on a Pinterest board.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    boardId: boardIdProp,
    adAccountId: adAccountIdProp,
    pinMetrics: Property.Checkbox({ displayName: 'Include Pin Metrics', required: false, defaultValue: false }),
  },
  sampleData: {
    id: '1234567890',
    title: 'Board Pin',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const result = await pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/pins`, {
      query: cleanObject({ ...adAccountQuery(props), pin_metrics: props.pinMetrics, page_size: 25 }),
    })
    await context.store.put('seenBoardPinIds', extractItems(result).map(itemId).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.delete('seenBoardPinIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const seen = new Set((await context.store.get<string[]>('seenBoardPinIds')) ?? [])
    const result = await pinterestRequest(context.auth, `/boards/${encodeSegment(String(props.boardId))}/pins`, {
      query: cleanObject({ ...adAccountQuery(props), pin_metrics: props.pinMetrics, page_size: 25 }),
    })
    const items = extractItems(result)
    const nextIds = items.map(itemId).filter(Boolean) as string[]
    await context.store.put('seenBoardPinIds', Array.from(new Set([...nextIds, ...seen])).slice(0, 500))
    return items.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
  },
})

const mediaUploadStatusChangedTrigger = createTrigger({
  name: 'media_upload_status_changed',
  displayName: 'Media Upload Status Changed',
  description: 'Poll a Pinterest media upload and emit when the upload details change.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
  },
  sampleData: {
    media_id: '1234567890',
    status: 'succeeded',
  },
  async onEnable(context) {
    const { mediaId } = context.propsValue as { mediaId: string }
    const result = await pinterestRequest(context.auth, `/media/${encodeSegment(mediaId)}`)
    await context.store.put('lastMediaFingerprint', fingerprint(result))
  },
  async onDisable(context) {
    await context.store.delete('lastMediaFingerprint')
  },
  async run(context) {
    const { mediaId } = context.propsValue as { mediaId: string }
    const result = await pinterestRequest(context.auth, `/media/${encodeSegment(mediaId)}`)
    const current = fingerprint(result)
    const previous = await context.store.get<string>('lastMediaFingerprint')
    await context.store.put('lastMediaFingerprint', current)
    return previous && previous !== current ? [result as JsonRecord] : []
  },
})

const asyncReportChangedTrigger = createTrigger({
  name: 'async_report_changed',
  displayName: 'Async Report Changed',
  description: 'Poll a Pinterest async analytics report token and emit when the report status payload changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    adAccountId: requiredAdAccountIdProp,
    token: Property.ShortText({ displayName: 'Report Token', required: true }),
  },
  sampleData: {},
  async onEnable(context) {
    const { adAccountId, token } = context.propsValue as { adAccountId: string; token: string }
    const result = await pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(adAccountId)}/reports`, { query: { token } })
    await context.store.put('lastReportFingerprint', fingerprint(result))
  },
  async onDisable(context) {
    await context.store.delete('lastReportFingerprint')
  },
  async run(context) {
    const { adAccountId, token } = context.propsValue as { adAccountId: string; token: string }
    const result = await pinterestRequest(context.auth, `/ad_accounts/${encodeSegment(adAccountId)}/reports`, { query: { token } })
    const current = fingerprint(result)
    const previous = await context.store.get<string>('lastReportFingerprint')
    await context.store.put('lastReportFingerprint', current)
    return previous && previous !== current ? [result as JsonRecord] : []
  },
})

export const pinterest = createPiece({
  displayName: 'Pinterest',
  description: 'Pinterest API v5 boards, Pins, media uploads, analytics, and ads workflows.',
  logoUrl: 'https://weavz.io/integrations/pinterest.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: pinterestOAuth,
  actions: [
    getUserAccountAction,
    getUserAccountAnalyticsAction,
    getTopPinsAnalyticsAction,
    getTopVideoPinsAnalyticsAction,
    listBoardsAction,
    searchBoardsAction,
    getBoardAction,
    createBoardAction,
    updateBoardAction,
    deleteBoardAction,
    listFollowersAction,
    listFollowingAction,
    listFollowingBoardsAction,
    listBoardPinsAction,
    listBoardSectionsAction,
    createBoardSectionAction,
    updateBoardSectionAction,
    deleteBoardSectionAction,
    listSectionPinsAction,
    listPinsAction,
    searchPinsAction,
    getPinAction,
    createImagePinFromUrlAction,
    createVideoPinFromMediaIdAction,
    createPinAction,
    savePinAction,
    updatePinAction,
    deletePinAction,
    getMultiPinAnalyticsAction,
    getPinAnalyticsAction,
    listPinProductTagsAction,
    addPinProductTagsAction,
    deletePinProductTagsAction,
    registerMediaUploadAction,
    getMediaUploadAction,
    listMediaUploadsAction,
    listAdAccountsAction,
    getAdAccountAnalyticsAction,
    listCampaignsAction,
    getCampaignAction,
    createCampaignsAction,
    updateCampaignsAction,
    listAdGroupsAction,
    listAdsAction,
    getAdAction,
    getCampaignAnalyticsAction,
    createAsyncReportAction,
    getAsyncReportAction,
    customApiCallAction,
  ],
  triggers: [
    newBoardTrigger,
    newFollowerTrigger,
    newPinTrigger,
    newBoardPinTrigger,
    mediaUploadStatusChangedTrigger,
    asyncReportChangedTrigger,
  ],
})
