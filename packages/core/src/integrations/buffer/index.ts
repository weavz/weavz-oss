import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken, secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>

const GRAPHQL_URL = 'https://api.buffer.com'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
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

function optionalJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return jsonArray(value, label)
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

function bufferToken(auth: unknown): string {
  try {
    return oauthAccessToken(auth, 'Buffer OAuth access token')
  } catch {
    return secretTextValue(auth, 'Buffer API key')
  }
}

async function bufferGraphql<T = unknown>(auth: unknown, query: string, variables?: JsonRecord): Promise<T> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bufferToken(auth)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })
  const text = await response.text()
  let parsed: unknown
  try {
    parsed = text ? JSON.parse(text) : undefined
  } catch {
    parsed = text
  }
  if (!response.ok) {
    throw new Error(`Buffer API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  if (isRecord(parsed) && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    throw new Error(`Buffer GraphQL error: ${JSON.stringify(parsed.errors)}`)
  }
  return parsed as T
}

function dataOf<T = unknown>(response: unknown, key: string): T {
  if (!isRecord(response) || !isRecord(response.data)) {
    throw new Error('Buffer GraphQL response did not include a data object.')
  }
  return response.data[key] as T
}

function postInput(props: JsonRecord, overrides: JsonRecord = {}): JsonRecord {
  return cleanObject({
    id: props.id,
    ideaId: props.ideaId,
    draftId: props.draftId,
    channelId: props.channelId,
    text: props.text,
    dueAt: props.dueAt,
    schedulingType: props.schedulingType ?? 'automatic',
    mode: props.mode ?? (props.dueAt ? 'customScheduled' : 'addToQueue'),
    tagIds: stringList(props.tagIds, 'Tag IDs'),
    assets: optionalJsonArray(props.assets, 'Assets'),
    metadata: jsonObject(props.metadata, 'Metadata'),
    source: props.source,
    aiAssisted: props.aiAssisted,
    saveToDraft: props.saveToDraft,
    ...jsonObject(props.additionalInput, 'Additional Input'),
    ...overrides,
  })
}

function postFilters(props: JsonRecord, statusOverride?: string): JsonRecord {
  const filter = cleanObject({
    channelIds: stringList(props.channelIds ?? props.profileId, 'Channel IDs'),
    status: statusOverride ? [statusOverride] : stringList(props.statuses ?? props.status, 'Statuses'),
    tagIds: stringList(props.tagIds, 'Tag IDs'),
    dueAt: jsonObject(props.dueAtFilter, 'Due At Filter'),
    createdAt: jsonObject(props.createdAtFilter, 'Created At Filter'),
    startDate: props.startDate,
    endDate: props.endDate,
    ...jsonObject(props.filter, 'Filter'),
  })
  return cleanObject({
    organizationId: props.organizationId,
    filter,
    sort: jsonArray(props.sort, 'Sort'),
    ...jsonObject(props.additionalInput, 'Additional Input'),
  })
}

function ideaContent(props: JsonRecord): JsonRecord {
  return cleanObject({
    title: props.title,
    text: props.text,
    media: jsonArray(props.media, 'Media'),
    tags: jsonArray(props.tags, 'Tags'),
    aiAssisted: props.aiAssisted,
    services: stringList(props.services, 'Services'),
    date: props.date,
    ...jsonObject(props.content, 'Content'),
  })
}

function edgeItems(value: unknown): JsonRecord[] {
  if (!isRecord(value) || !Array.isArray(value.edges)) return []
  return value.edges.map(edge => isRecord(edge) && isRecord(edge.node) ? edge.node : undefined).filter(isRecord)
}

function itemId(item: JsonRecord): string | undefined {
  const id = item.id ?? item.channelId ?? item.organizationId
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function statusOf(item: JsonRecord): string {
  const status = item.status ?? item.shareMode ?? item.notificationStatus ?? ''
  return typeof status === 'string' || typeof status === 'number' ? String(status) : JSON.stringify(status)
}

const POST_FIELDS = `
  fragment PostFields on Post {
    id
    ideaId
    status
    via
    schedulingType
    isCustomScheduled
    createdAt
    updatedAt
    dueAt
    sentAt
    text
    externalLink
    channelId
    channelService
    sharedNow
    shareMode
    allowedActions
    tags { id name color }
    assets {
      id
      type
      mimeType
      source
      thumbnail
    }
    metrics { type name description value unit }
    metricsUpdatedAt
    error { message supportUrl rawError }
  }
`

const CHANNEL_FIELDS = `
  id
  allowedActions
  scopes
  avatar
  createdAt
  descriptor
  displayName
  isDisconnected
  isLocked
  isNew
  isQueuePaused
  name
  organizationId
  products
  service
  serviceId
  timezone
  type
  updatedAt
  weeklyPostingLimit { sent scheduled limit }
  postingGoal { goal sentCount scheduledCount status periodStart periodEnd }
  postingSchedule { day times paused }
`

const ACCOUNT_QUERY = `
  query BufferAccount {
    account {
      id
      email
      backupEmail
      avatar
      createdAt
      timezone
      name
      organizations { id name ownerEmail channelCount members { totalCount } limits { channels members scheduledPosts tags ideas ideaGroups postTemplates } }
      connectedApps { clientId name description website createdAt }
    }
  }
`

const ORGANIZATIONS_QUERY = `
  query BufferOrganizations($filter: OrganizationFilterInput) {
    account {
      organizations(filter: $filter) {
        id
        name
        ownerEmail
        channelCount
        members { totalCount }
        limits { channels members scheduledPosts scheduledThreadsPerChannel scheduledStoriesPerChannel generateContent tags ideas ideaGroups savedReplies postTemplates }
      }
    }
  }
`

const CHANNEL_QUERY = `
  query BufferChannel($input: ChannelInput!) {
    channel(input: $input) { ${CHANNEL_FIELDS} }
  }
`

const CHANNELS_QUERY = `
  query BufferChannels($input: ChannelsInput!) {
    channels(input: $input) { ${CHANNEL_FIELDS} }
  }
`

const POST_QUERY = `
  query BufferPost($input: PostInput!) {
    post(input: $input) { ...PostFields }
  }
  ${POST_FIELDS}
`

const POSTS_QUERY = `
  query BufferPosts($input: PostsInput!, $first: Int, $after: String) {
    posts(input: $input, first: $first, after: $after) {
      edges { cursor node { ...PostFields } }
      pageInfo { startCursor endCursor hasPreviousPage hasNextPage }
    }
  }
  ${POST_FIELDS}
`

const CREATE_POST_MUTATION = `
  mutation BufferCreatePost($input: CreatePostInput!) {
    createPost(input: $input) {
      __typename
      ... on PostActionSuccess { post { ...PostFields } }
      ... on MutationError { message }
    }
  }
  ${POST_FIELDS}
`

const EDIT_POST_MUTATION = `
  mutation BufferEditPost($input: EditPostInput!) {
    editPost(input: $input) {
      __typename
      ... on PostActionSuccess { post { ...PostFields } }
      ... on MutationError { message }
    }
  }
  ${POST_FIELDS}
`

const DELETE_POST_MUTATION = `
  mutation BufferDeletePost($input: DeletePostInput!) {
    deletePost(input: $input) {
      __typename
      ... on DeletePostSuccess { id }
      ... on MutationError { message }
    }
  }
`

const DAILY_LIMITS_QUERY = `
  query BufferDailyPostingLimits($input: DailyPostingLimitsInput!) {
    dailyPostingLimits(input: $input) {
      channelId
      sent
      scheduled
      limit
      isAtLimit
    }
  }
`

const AGGREGATED_METRICS_QUERY = `
  query BufferAggregatedPostMetrics($input: AggregatedPostMetricsInput!) {
    aggregatedPostMetrics(input: $input) {
      metrics { type name description value unit }
      metricsUpdatedAt
    }
  }
`

const IDEAS_QUERY = `
  query BufferIdeas($input: IdeasInput!, $first: Int, $after: String) {
    ideas(input: $input, first: $first, after: $after) {
      edges {
        cursor
        node {
          id
          organizationId
          groupId
          position
          createdAt
          updatedAt
          content { title text aiAssisted services date tags { id name color } media { id url thumbnailUrl type } }
        }
      }
      pageInfo { startCursor endCursor hasPreviousPage hasNextPage }
    }
  }
`

const IDEA_GROUPS_QUERY = `
  query BufferIdeaGroups($input: IdeaGroupsInput!) {
    ideaGroups(input: $input) { id name isLocked }
  }
`

const CREATE_IDEA_MUTATION = `
  mutation BufferCreateIdea($input: CreateIdeaInput!) {
    createIdea(input: $input) {
      __typename
      ... on Idea {
        id
        organizationId
        groupId
        position
        createdAt
        updatedAt
        content { title text aiAssisted services date tags { id name color } media { id url thumbnailUrl type } }
      }
      ... on IdeaResponse { idea { id organizationId content { title text } } refreshIdeas }
      ... on MutationError { message }
    }
  }
`

const bufferOAuth = PieceAuth.OAuth2({
  displayName: 'Buffer OAuth',
  description: 'Connect Buffer with OAuth 2.0 authorization code + PKCE.',
  required: true,
  authUrl: 'https://auth.buffer.com/auth',
  tokenUrl: 'https://auth.buffer.com/token',
  scope: ['posts:write', 'posts:read', 'ideas:read', 'ideas:write', 'account:read', 'account:write', 'offline_access'],
  pkce: true,
  pkceMethod: 'S256',
})

const bufferApiKey = PieceAuth.SecretText({
  displayName: 'Buffer API Key',
  description: 'Personal Buffer API key from Settings -> API. Sent as a Bearer token to https://api.buffer.com.',
  required: true,
})

const organizationIdProp = Property.ShortText({ displayName: 'Organization ID', required: true })
const channelIdProp = Property.ShortText({ displayName: 'Channel ID', required: true })
const postIdProp = Property.ShortText({ displayName: 'Post ID', required: true })
const firstProp = Property.Number({ displayName: 'First', description: 'Cursor page size.', required: false, defaultValue: 20 })
const afterProp = Property.ShortText({ displayName: 'After Cursor', required: false })
const additionalInputProp = Property.Json({ displayName: 'Additional Input', description: 'Optional current Buffer GraphQL input fields to merge into the request.', required: false })
const filterProp = Property.Json({ displayName: 'Filter', description: 'Optional Buffer PostsFiltersInput object.', required: false })
const sortProp = Property.Json({ displayName: 'Sort', description: 'Optional array of Buffer PostSortInput objects, e.g. [{"field":"dueAt","direction":"asc"}].', required: false })
const statusProp = Property.StaticDropdown({
  displayName: 'Status',
  required: false,
  options: {
    options: [
      { label: 'Scheduled', value: 'scheduled' },
      { label: 'Sent', value: 'sent' },
      { label: 'Draft', value: 'draft' },
      { label: 'Error', value: 'error' },
    ],
  },
})
const modeProp = Property.StaticDropdown({
  displayName: 'Share Mode',
  required: false,
  defaultValue: 'addToQueue',
  options: {
    options: [
      { label: 'Add To Queue', value: 'addToQueue' },
      { label: 'Share Now', value: 'shareNow' },
      { label: 'Share Next', value: 'shareNext' },
      { label: 'Custom Scheduled', value: 'customScheduled' },
    ],
  },
})
const schedulingTypeProp = Property.StaticDropdown({
  displayName: 'Scheduling Type',
  required: false,
  defaultValue: 'automatic',
  options: {
    options: [
      { label: 'Automatic Publishing', value: 'automatic' },
      { label: 'Notification Publishing', value: 'notification' },
    ],
  },
})

const getAccount = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Retrieve the authenticated Buffer account, organizations, and connected apps.',
  requireAuth: true,
  props: {},
  async run(context) {
    return dataOf(await bufferGraphql(context.auth, ACCOUNT_QUERY), 'account')
  },
})

const listOrganizations = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Buffer organizations accessible to the authenticated account.',
  requireAuth: true,
  props: { organizationId: Property.ShortText({ displayName: 'Organization ID Filter', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const filter = props.organizationId ? { organizationId: props.organizationId } : undefined
    const account = dataOf<JsonRecord>(await bufferGraphql(context.auth, ORGANIZATIONS_QUERY, { filter }), 'account')
    return account.organizations
  },
})

const getChannel = createAction({
  name: 'get_channel',
  displayName: 'Get Channel',
  description: 'Retrieve one Buffer channel, including schedule, posting goal, and limits.',
  requireAuth: true,
  props: { channelId: channelIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, CHANNEL_QUERY, { input: { id: props.channelId } }), 'channel')
  },
})

const listProfiles = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'Compatibility action that lists Buffer channels for an organization.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    filter: Property.Json({ displayName: 'Channel Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, CHANNELS_QUERY, { input: cleanObject({ organizationId: props.organizationId, filter: jsonObject(props.filter, 'Channel Filter') }) }), 'channels')
  },
})

const listChannels = createAction({
  name: 'list_channels',
  displayName: 'List Channels',
  description: 'List Buffer channels for an organization with optional channel filters.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    filter: Property.Json({ displayName: 'Channel Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, CHANNELS_QUERY, { input: cleanObject({ organizationId: props.organizationId, filter: jsonObject(props.filter, 'Channel Filter') }) }), 'channels')
  },
})

const getDailyPostingLimits = createAction({
  name: 'get_daily_posting_limits',
  displayName: 'Get Daily Posting Limits',
  description: 'Check daily posting limit status for Buffer channels.',
  requireAuth: true,
  props: {
    channelIds: Property.ShortText({ displayName: 'Channel IDs', description: 'Comma-separated or JSON array.', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'Optional ISO date/datetime.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, DAILY_LIMITS_QUERY, {
      input: cleanObject({ channelIds: stringList(props.channelIds, 'Channel IDs'), date: props.date }),
    }), 'dailyPostingLimits')
  },
})

const getPost = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a Buffer post by ID, including assets and metrics when available.',
  requireAuth: true,
  props: { updateId: Property.ShortText({ displayName: 'Post ID', description: 'Compatibility alias for Buffer post ID.', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, POST_QUERY, { input: { id: props.updateId } }), 'post')
  },
})

function postsAction(name: string, displayName: string, description: string, statusOverride?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      organizationId: organizationIdProp,
      channelIds: Property.ShortText({ displayName: 'Channel IDs', description: 'Comma-separated or JSON array.', required: false }),
      statuses: statusOverride ? Property.ShortText({ displayName: 'Statuses', required: false }) : Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated or JSON array, e.g. scheduled,sent,draft.', required: false }),
      tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
      startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
      endDate: Property.ShortText({ displayName: 'End Date', required: false }),
      dueAtFilter: Property.Json({ displayName: 'Due At Filter', description: 'DateTimeComparator object.', required: false }),
      createdAtFilter: Property.Json({ displayName: 'Created At Filter', description: 'DateTimeComparator object.', required: false }),
      filter: filterProp,
      sort: sortProp,
      first: firstProp,
      after: afterProp,
      additionalInput: additionalInputProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return dataOf(await bufferGraphql(context.auth, POSTS_QUERY, {
        input: postFilters(props, statusOverride),
        first: props.first,
        after: props.after,
      }), 'posts')
    },
  })
}

const listPosts = postsAction('list_posts', 'List Posts', 'List Buffer posts with filters, sorting, and cursor pagination.')
const getScheduledPosts = postsAction('get_scheduled_posts', 'Get Scheduled Posts', 'List scheduled Buffer posts for future publishing.', 'scheduled')
const getSentPostsWithMetrics = postsAction('get_sent_posts_with_metrics', 'Get Sent Posts With Metrics', 'List sent Buffer posts including daily-refreshed metrics.', 'sent')

const listUpdates = createAction({
  name: 'list_updates',
  displayName: 'List Updates',
  description: 'Compatibility action that lists posts for one Buffer channel by status.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    profileId: Property.ShortText({ displayName: 'Profile / Channel ID', required: true }),
    status: statusProp,
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    after: afterProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, POSTS_QUERY, {
      input: postFilters({ ...props, statuses: props.status ? [props.status] : undefined }),
      first: props.count ?? 20,
      after: props.after,
    }), 'posts')
  },
})

const getPostMetrics = createAction({
  name: 'get_post_metrics',
  displayName: 'Get Post Metrics',
  description: 'Get metrics for a single sent Buffer post.',
  requireAuth: true,
  props: { postId: postIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, POST_QUERY, { input: { id: props.postId } }), 'post')
  },
})

const aggregatePostMetrics = createAction({
  name: 'aggregate_post_metrics',
  displayName: 'Aggregate Post Metrics',
  description: 'Aggregate normalized Buffer post metrics for a date window of up to 365 days.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    startDateTime: Property.ShortText({ displayName: 'Start DateTime', required: true }),
    endDateTime: Property.ShortText({ displayName: 'End DateTime', required: true }),
    channelIds: Property.ShortText({ displayName: 'Channel IDs', description: 'Comma-separated or JSON array.', required: false }),
    tags: Property.Json({ displayName: 'Tags Filter', description: 'Optional TagComparator object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, AGGREGATED_METRICS_QUERY, {
      input: cleanObject({
        organizationId: props.organizationId,
        startDateTime: props.startDateTime,
        endDateTime: props.endDateTime,
        channelIds: stringList(props.channelIds, 'Channel IDs'),
        tags: jsonObject(props.tags, 'Tags Filter'),
      }),
    }), 'aggregatedPostMetrics')
  },
})

async function createOnePost(auth: unknown, input: JsonRecord): Promise<unknown> {
  return dataOf(await bufferGraphql(auth, CREATE_POST_MUTATION, { input }), 'createPost')
}

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Compatibility action that creates Buffer posts for one or more channels.',
  requireAuth: true,
  props: {
    profileIds: Property.Json({ displayName: 'Profile / Channel IDs', description: 'JSON array of channel IDs.', required: true }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    scheduledAt: Property.ShortText({ displayName: 'Scheduled At', description: 'Optional ISO datetime. When set, mode becomes customScheduled.', required: false }),
    media: Property.Json({ displayName: 'Media', description: 'Compatibility media object or current assets array.', required: false }),
    schedulingType: schedulingTypeProp,
    mode: modeProp,
    tagIds: Property.ShortText({ displayName: 'Tag IDs', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    additionalInput: additionalInputProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const channelIds = jsonArray(props.profileIds, 'Profile / Channel IDs').map(value => requiredString(value, 'Profile / Channel ID'))
    const media = jsonValue(props.media, 'Media')
    const assets = Array.isArray(media)
      ? media
      : isRecord(media) && media.picture
        ? [{ image: { url: media.picture, thumbnailUrl: media.thumbnail } }]
        : isRecord(media) && media.link
          ? [{ link: { url: media.link, title: media.title, description: media.description, thumbnailUrl: media.picture } }]
          : []
    const dueAt = props.scheduledAt
    const mode = dueAt ? 'customScheduled' : props.mode
    const results = []
    for (const channelId of channelIds) {
      results.push(await createOnePost(context.auth, postInput({ ...props, channelId, dueAt, mode, assets })))
    }
    return results
  },
})

function createPostAction(name: string, displayName: string, description: string, config: {
  extraProps?: PropertyMap
  assetsFromProps?: (props: JsonRecord) => unknown[]
  inputOverrides?: (props: JsonRecord) => JsonRecord
} = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      channelId: channelIdProp,
      text: Property.LongText({ displayName: 'Text', required: false }),
      dueAt: Property.ShortText({ displayName: 'Due At', description: 'Required when Share Mode is customScheduled.', required: false }),
      schedulingType: schedulingTypeProp,
      mode: modeProp,
      tagIds: Property.ShortText({ displayName: 'Tag IDs', description: 'Comma-separated or JSON array.', required: false }),
      assets: Property.Json({ displayName: 'Assets', description: 'Current Buffer AssetInput array.', required: false }),
      metadata: Property.Json({ displayName: 'Metadata', description: 'Current Buffer PostInputMetaData object.', required: false }),
      source: Property.ShortText({ displayName: 'Source', required: false, defaultValue: 'weavz' }),
      aiAssisted: Property.Checkbox({ displayName: 'AI Assisted', required: false, defaultValue: false }),
      saveToDraft: Property.Checkbox({ displayName: 'Save To Draft', required: false, defaultValue: false }),
      additionalInput: additionalInputProp,
      ...(config.extraProps ?? {}),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const assets = config.assetsFromProps ? config.assetsFromProps(props) : jsonArray(props.assets, 'Assets')
      return createOnePost(context.auth, postInput({ ...props, assets }, config.inputOverrides?.(props) ?? {}))
    },
  })
}

const createTextPost = createPostAction('create_text_post', 'Create Text Post', 'Create a text post in Buffer.')
const createScheduledPost = createPostAction('create_scheduled_post', 'Create Scheduled Post', 'Create a Buffer post scheduled for a specific date/time.', {
  extraProps: {
    dueAt: Property.ShortText({ displayName: 'Due At', description: 'ISO datetime to publish the post.', required: true }),
  },
  inputOverrides: () => ({ mode: 'customScheduled' }),
})
const addPostToQueue = createPostAction('add_post_to_queue', 'Add Post To Queue', 'Create a Buffer post at the next queue slot.', {
  inputOverrides: () => ({ mode: 'addToQueue' }),
})
const sharePostNext = createPostAction('share_post_next', 'Share Post Next', 'Create a Buffer post as the next queued item.', {
  inputOverrides: () => ({ mode: 'shareNext' }),
})
const sharePostNow = createPostAction('share_post_now', 'Share Post Now', 'Create and publish a Buffer post immediately.', {
  inputOverrides: () => ({ mode: 'shareNow' }),
})
const createDraftPost = createPostAction('create_draft_post', 'Create Draft Post', 'Create a Buffer draft post.', {
  inputOverrides: () => ({ saveToDraft: true }),
})
const createImagePost = createPostAction('create_image_post', 'Create Image Post', 'Create a Buffer post with a publicly hosted image URL.', {
  extraProps: {
    imageUrl: Property.LongText({ displayName: 'Image URL', description: 'Public, stable direct HTTPS image URL.', required: true }),
    thumbnailUrl: Property.LongText({ displayName: 'Thumbnail URL', required: false }),
    imageMetadata: Property.Json({ displayName: 'Image Metadata', required: false }),
  },
  assetsFromProps: props => [{
    image: cleanObject({
      url: requiredString(props.imageUrl, 'Image URL'),
      thumbnailUrl: props.thumbnailUrl,
      metadata: jsonObject(props.imageMetadata, 'Image Metadata'),
    }),
  }],
})

const createVideoPost = createPostAction('create_video_post', 'Create Video Post', 'Create a Buffer post with a publicly hosted video URL.', {
  extraProps: {
    videoUrl: Property.LongText({ displayName: 'Video URL', description: 'Public, stable direct HTTPS video URL.', required: true }),
    thumbnailUrl: Property.LongText({ displayName: 'Thumbnail URL', required: false }),
    videoMetadata: Property.Json({ displayName: 'Video Metadata', required: false }),
  },
  assetsFromProps: props => [{
    video: cleanObject({
      url: requiredString(props.videoUrl, 'Video URL'),
      thumbnailUrl: props.thumbnailUrl,
      metadata: jsonObject(props.videoMetadata, 'Video Metadata'),
    }),
  }],
})

const createThreadedPost = createAction({
  name: 'create_threaded_post',
  displayName: 'Create Threaded Post',
  description: 'Create a Buffer threaded post for networks that support thread metadata.',
  requireAuth: true,
  props: {
    channelId: channelIdProp,
    service: Property.StaticDropdown({
      displayName: 'Thread Service',
      required: true,
      options: { options: [{ label: 'X / Twitter', value: 'twitter' }, { label: 'Threads', value: 'threads' }, { label: 'Mastodon', value: 'mastodon' }, { label: 'Bluesky', value: 'bluesky' }] },
    }),
    thread: Property.Json({ displayName: 'Thread', description: 'Array of ThreadedPostInput objects. First text should match Text.', required: true }),
    text: Property.LongText({ displayName: 'Text', description: 'Root post text.', required: true }),
    dueAt: Property.ShortText({ displayName: 'Due At', required: false }),
    schedulingType: schedulingTypeProp,
    mode: modeProp,
    tagIds: Property.ShortText({ displayName: 'Tag IDs', required: false }),
    additionalInput: additionalInputProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const thread = jsonArray(props.thread, 'Thread')
    return createOnePost(context.auth, postInput({
      ...props,
      metadata: { [requiredString(props.service, 'Thread Service')]: { thread } },
    }))
  },
})

const editPost = createAction({
  name: 'edit_post',
  displayName: 'Edit Post',
  description: 'Edit a Buffer post by ID.',
  requireAuth: true,
  props: {
    postId: postIdProp,
    text: Property.LongText({ displayName: 'Text', required: false }),
    dueAt: Property.ShortText({ displayName: 'Due At', required: false }),
    schedulingType: schedulingTypeProp,
    mode: modeProp,
    tagIds: Property.ShortText({ displayName: 'Tag IDs', required: false }),
    assets: Property.Json({ displayName: 'Assets', description: 'Current Buffer AssetInput array. Omit to preserve; [] clears.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    aiAssisted: Property.Checkbox({ displayName: 'AI Assisted', required: false }),
    saveToDraft: Property.Checkbox({ displayName: 'Save To Draft', required: false }),
    additionalInput: additionalInputProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, EDIT_POST_MUTATION, {
      input: postInput({ ...props, id: props.postId }),
    }), 'editPost')
  },
})

const deletePost = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a Buffer post by ID.',
  requireAuth: true,
  props: {
    postId: postIdProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a Buffer post.')
    return dataOf(await bufferGraphql(context.auth, DELETE_POST_MUTATION, { input: { id: props.postId } }), 'deletePost')
  },
})

const listIdeaGroups = createAction({
  name: 'list_idea_groups',
  displayName: 'List Idea Groups',
  description: 'List Buffer idea groups for an organization.',
  requireAuth: true,
  props: { organizationId: organizationIdProp },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, IDEA_GROUPS_QUERY, { input: { organizationId: props.organizationId } }), 'ideaGroups')
  },
})

const listIdeas = createAction({
  name: 'list_ideas',
  displayName: 'List Ideas',
  description: 'List Buffer ideas with cursor pagination and optional tag filtering.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    tagsFilter: Property.Json({ displayName: 'Tags Filter', description: 'Optional TagComparator object.', required: false }),
    first: firstProp,
    after: afterProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, IDEAS_QUERY, {
      input: cleanObject({ organizationId: props.organizationId, tagsFilter: jsonObject(props.tagsFilter, 'Tags Filter') }),
      first: props.first,
      after: props.after,
    }), 'ideas')
  },
})

const createIdea = createAction({
  name: 'create_idea',
  displayName: 'Create Idea',
  description: 'Create a Buffer idea for an organization.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    text: Property.LongText({ displayName: 'Text', required: false }),
    media: Property.Json({ displayName: 'Media', description: 'Optional IdeaMediaInput array with public media URLs.', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional TagInput array.', required: false }),
    services: Property.ShortText({ displayName: 'Services', description: 'Comma-separated or JSON array.', required: false }),
    date: Property.ShortText({ displayName: 'Target Date', required: false }),
    group: Property.Json({ displayName: 'Group Placement', description: 'Optional IdeaGroupInput.', required: false }),
    templateId: Property.ShortText({ displayName: 'Template ID', required: false }),
    cta: Property.ShortText({ displayName: 'CTA', required: false }),
    content: Property.Json({ displayName: 'Content Override', description: 'Optional raw IdeaContentInput merged with named fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return dataOf(await bufferGraphql(context.auth, CREATE_IDEA_MUTATION, {
      input: cleanObject({
        organizationId: props.organizationId,
        content: ideaContent(props),
        cta: props.cta,
        group: jsonObject(props.group, 'Group Placement'),
        templateId: props.templateId,
      }),
    }), 'createIdea')
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Run a custom Buffer GraphQL query or mutation against https://api.buffer.com.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GraphQL Query', required: true }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bufferGraphql(context.auth, requiredString(props.query, 'GraphQL Query'), jsonObject(props.variables, 'Variables'))
  },
})

async function postsForTrigger(auth: unknown, props: JsonRecord, status?: string): Promise<JsonRecord[]> {
  const response = dataOf<JsonRecord>(await bufferGraphql(auth, POSTS_QUERY, {
    input: postFilters(props, status),
    first: props.first ?? 50,
    after: undefined,
  }), 'posts')
  return edgeItems(response)
}

function collectionTrigger(config: {
  name: string
  displayName: string
  description: string
  status?: string
  props?: PropertyMap
  storeKey: string
  sampleData: JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      organizationId: organizationIdProp,
      channelIds: Property.ShortText({ displayName: 'Channel IDs', description: 'Comma-separated or JSON array.', required: false }),
      first: firstProp,
      filter: filterProp,
      sort: sortProp,
      additionalInput: additionalInputProp,
      ...(config.props ?? {}),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const items = await postsForTrigger(context.auth, context.propsValue as JsonRecord, config.status)
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const items = await postsForTrigger(context.auth, context.propsValue as JsonRecord, config.status)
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

const newPost = collectionTrigger({
  name: 'new_post',
  displayName: 'New Post',
  description: 'Triggers when a new Buffer post appears for the selected filters.',
  storeKey: 'bufferPostIds',
  sampleData: { id: 'post_123', status: 'scheduled', text: 'Launch post' },
})

const newScheduledPost = collectionTrigger({
  name: 'new_scheduled_post',
  displayName: 'New Scheduled Post',
  description: 'Triggers when a new scheduled Buffer post appears.',
  status: 'scheduled',
  storeKey: 'bufferScheduledPostIds',
  sampleData: { id: 'post_123', status: 'scheduled', dueAt: '2026-07-01T10:00:00Z' },
})

const postSent = collectionTrigger({
  name: 'post_sent',
  displayName: 'Post Sent',
  description: 'Triggers when a Buffer post has been sent.',
  status: 'sent',
  props: {
    profileId: Property.ShortText({ displayName: 'Profile / Channel ID', description: 'Compatibility single-channel filter.', required: false }),
  },
  storeKey: 'bufferSentPostIds',
  sampleData: { id: 'post_123', status: 'sent', sentAt: '2026-06-30T12:00:00Z' },
})

const newDraftPost = collectionTrigger({
  name: 'new_draft_post',
  displayName: 'New Draft Post',
  description: 'Triggers when a new Buffer draft post appears.',
  status: 'draft',
  storeKey: 'bufferDraftPostIds',
  sampleData: { id: 'post_123', status: 'draft', text: 'Draft idea' },
})

const postStatusChanged = createTrigger({
  name: 'post_status_changed',
  displayName: 'Post Status Changed',
  description: 'Triggers when a Buffer post status changes for the selected filters.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    channelIds: Property.ShortText({ displayName: 'Channel IDs', description: 'Comma-separated or JSON array.', required: false }),
    statuses: Property.ShortText({ displayName: 'Statuses', required: false }),
    first: firstProp,
    filter: filterProp,
    sort: sortProp,
    additionalInput: additionalInputProp,
  },
  sampleData: { id: 'post_123', previousStatus: 'scheduled', currentStatus: 'sent' },
  async onEnable(context) {
    const items = await postsForTrigger(context.auth, context.propsValue as JsonRecord)
    const state: Record<string, string> = {}
    for (const item of items) {
      const id = itemId(item)
      if (id) state[id] = statusOf(item)
    }
    await context.store.put('bufferPostStatusMap', JSON.stringify(state))
  },
  async onDisable(context) {
    await context.store.delete('bufferPostStatusMap')
  },
  async run(context) {
    const items = await postsForTrigger(context.auth, context.propsValue as JsonRecord)
    const previous = JSON.parse(((await context.store.get('bufferPostStatusMap')) as string | null) ?? '{}') as Record<string, string>
    const next: Record<string, string> = {}
    const changed: JsonRecord[] = []
    for (const item of items) {
      const id = itemId(item)
      if (!id) continue
      const status = statusOf(item)
      next[id] = status
      if (previous[id] !== undefined && previous[id] !== status) changed.push({ ...item, previousStatus: previous[id], currentStatus: status })
    }
    await context.store.put('bufferPostStatusMap', JSON.stringify(next))
    return changed
  },
})

function snapshotTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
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
      await context.store.put(`${config.name}:snapshot`, JSON.stringify(await config.request(context.auth, context.propsValue as JsonRecord)))
    },
    async onDisable(context) {
      await context.store.delete(`${config.name}:snapshot`)
    },
    async run(context) {
      const current = await config.request(context.auth, context.propsValue as JsonRecord)
      const previous = ((await context.store.get(`${config.name}:snapshot`)) as string | null) ?? ''
      const next = JSON.stringify(current)
      await context.store.put(`${config.name}:snapshot`, next)
      return previous && previous !== next ? [current] : []
    },
  })
}

const postMetricsChanged = snapshotTrigger({
  name: 'post_metrics_changed',
  displayName: 'Post Metrics Changed',
  description: 'Triggers when a Buffer post metrics snapshot changes.',
  props: { postId: postIdProp },
  request: async (auth, props) => dataOf(await bufferGraphql(auth, POST_QUERY, { input: { id: props.postId } }), 'post'),
  sampleData: { id: 'post_123', metrics: [{ type: 'reactions', value: 10, unit: 'count' }] },
})

const aggregateMetricsChanged = snapshotTrigger({
  name: 'aggregate_metrics_changed',
  displayName: 'Aggregate Metrics Changed',
  description: 'Triggers when a Buffer aggregate metrics snapshot changes.',
  props: {
    organizationId: organizationIdProp,
    startDateTime: Property.ShortText({ displayName: 'Start DateTime', required: true }),
    endDateTime: Property.ShortText({ displayName: 'End DateTime', required: true }),
    channelIds: Property.ShortText({ displayName: 'Channel IDs', required: false }),
    tags: Property.Json({ displayName: 'Tags Filter', required: false }),
  },
  request: async (auth, props) => dataOf(await bufferGraphql(auth, AGGREGATED_METRICS_QUERY, {
    input: cleanObject({
      organizationId: props.organizationId,
      startDateTime: props.startDateTime,
      endDateTime: props.endDateTime,
      channelIds: stringList(props.channelIds, 'Channel IDs'),
      tags: jsonObject(props.tags, 'Tags Filter'),
    }),
  }), 'aggregatedPostMetrics'),
  sampleData: { metrics: [{ type: 'postCount', value: 12, unit: 'count' }] },
})

const dailyPostingLimitChanged = snapshotTrigger({
  name: 'daily_posting_limit_changed',
  displayName: 'Daily Posting Limit Changed',
  description: 'Triggers when daily posting limit status changes for selected Buffer channels.',
  props: {
    channelIds: Property.ShortText({ displayName: 'Channel IDs', required: true }),
    date: Property.ShortText({ displayName: 'Date', required: false }),
  },
  request: async (auth, props) => dataOf(await bufferGraphql(auth, DAILY_LIMITS_QUERY, {
    input: cleanObject({ channelIds: stringList(props.channelIds, 'Channel IDs'), date: props.date }),
  }), 'dailyPostingLimits'),
  sampleData: { channelId: 'channel_123', sent: 2, scheduled: 4, limit: 25, isAtLimit: false },
})

const newIdea = createTrigger({
  name: 'new_idea',
  displayName: 'New Idea',
  description: 'Triggers when a new Buffer idea appears.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    tagsFilter: Property.Json({ displayName: 'Tags Filter', required: false }),
    first: firstProp,
  },
  sampleData: { id: 'idea_123', content: { title: 'Campaign idea' } },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const ideas = edgeItems(dataOf(await bufferGraphql(context.auth, IDEAS_QUERY, {
      input: cleanObject({ organizationId: props.organizationId, tagsFilter: jsonObject(props.tagsFilter, 'Tags Filter') }),
      first: props.first ?? 50,
    }), 'ideas'))
    await context.store.put('bufferIdeaIds', JSON.stringify(ideas.map(itemId).filter(Boolean)))
  },
  async onDisable(context) {
    await context.store.delete('bufferIdeaIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const ideas = edgeItems(dataOf(await bufferGraphql(context.auth, IDEAS_QUERY, {
      input: cleanObject({ organizationId: props.organizationId, tagsFilter: jsonObject(props.tagsFilter, 'Tags Filter') }),
      first: props.first ?? 50,
    }), 'ideas'))
    const seen = new Set(JSON.parse(((await context.store.get('bufferIdeaIds')) as string | null) ?? '[]') as string[])
    const fresh = ideas.filter(item => {
      const id = itemId(item)
      return id && !seen.has(id)
    })
    for (const idea of ideas) {
      const id = itemId(idea)
      if (id) seen.add(id)
    }
    await context.store.put('bufferIdeaIds', JSON.stringify([...seen].slice(-1000)))
    return fresh
  },
})

export const buffer = createPiece({
  displayName: 'Buffer',
  description: 'Create, schedule, edit, delete, and report on Buffer posts, channels, organizations, ideas, and metrics.',
  logoUrl: 'https://weavz.io/integrations/buffer.svg',
  authors: ['weavz'],
  minimumSupportedRelease: '0.36.1',
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: [bufferApiKey, bufferOAuth],
  actions: [
    getAccount,
    listOrganizations,
    getChannel,
    listProfiles,
    listChannels,
    getDailyPostingLimits,
    getPost,
    listUpdates,
    listPosts,
    getScheduledPosts,
    getSentPostsWithMetrics,
    getPostMetrics,
    aggregatePostMetrics,
    createPost,
    createTextPost,
    addPostToQueue,
    sharePostNext,
    sharePostNow,
    createImagePost,
    createVideoPost,
    createScheduledPost,
    createDraftPost,
    createThreadedPost,
    editPost,
    deletePost,
    listIdeaGroups,
    listIdeas,
    createIdea,
    customApiCall,
  ],
  triggers: [
    postSent,
    newPost,
    newScheduledPost,
    newDraftPost,
    postStatusChanged,
    postMetricsChanged,
    aggregateMetricsChanged,
    dailyPostingLimitChanged,
    newIdea,
  ],
})
