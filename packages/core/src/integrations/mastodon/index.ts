import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type MastodonAuth = {
  instanceUrl: string
  accessToken: string
}

function normalizeInstanceUrl(raw: string): string {
  return normalizePublicHttpsServiceUrl(raw, 'Mastodon instance URL')
}

function getAuth(auth: unknown): { baseUrl: string; token: string } {
  const value = auth as MastodonAuth
  if (!value?.instanceUrl || !value?.accessToken) {
    throw new Error('Mastodon instance URL and access token are required')
  }
  return {
    baseUrl: normalizeInstanceUrl(value.instanceUrl),
    token: value.accessToken,
  }
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const url = new URL(`https://mastodon.local${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return `${url.pathname}${url.search}`
}

async function mastodonRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: Record<string, unknown>; body?: Record<string, unknown>; form?: boolean } = {}
): Promise<any> {
  const { baseUrl, token } = getAuth(auth)
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  let body: BodyInit | undefined
  if (options.body && method !== 'GET') {
    if (options.form) {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(options.body)) {
        if (value === undefined || value === null || value === '') continue
        if (Array.isArray(value)) {
          for (const item of value) params.append(`${key}[]`, String(item))
        } else {
          params.set(key, String(value))
        }
      }
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      body = params
    } else {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.body)
    }
  }

  const response = await fetch(`${baseUrl}${appendQuery(path, options.query)}`, { method, headers, body })
  if (response.status === 204) return { success: true }
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Mastodon API error (${response.status}): ${data?.error || text || response.statusText}`)
  }
  return data
}

const mastodonAuth = PieceAuth.CustomAuth({
  displayName: 'Mastodon Access Token',
  description: 'Connect to a Mastodon-compatible server with a user access token. Create tokens in your instance preferences under Development.',
  required: true,
  props: {
    instanceUrl: Property.ShortText({
      displayName: 'Instance URL',
      description: 'Base URL of the Mastodon server, for example https://mastodon.social.',
      required: true,
      defaultValue: 'https://mastodon.social',
    }),
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'User access token with the scopes required by the actions you enable.',
      required: true,
    }),
  },
})

const visibilityDropdown = Property.StaticDropdown({
  displayName: 'Visibility',
  required: false,
  defaultValue: 'public',
  options: {
    options: [
      { label: 'Public', value: 'public' },
      { label: 'Unlisted', value: 'unlisted' },
      { label: 'Followers only', value: 'private' },
      { label: 'Mentioned accounts only', value: 'direct' },
    ],
  },
})

const createStatus = createAction({
  name: 'create_status',
  displayName: 'Create Status',
  description: 'Publish a Mastodon status.',
  requireAuth: true,
  props: {
    status: Property.LongText({ displayName: 'Status Text', required: true }),
    visibility: visibilityDropdown,
    in_reply_to_id: Property.ShortText({ displayName: 'Reply To Status ID', required: false }),
    sensitive: Property.Checkbox({ displayName: 'Sensitive Media', required: false, defaultValue: false }),
    spoiler_text: Property.ShortText({ displayName: 'Content Warning', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'Optional ISO 639-1 language code.', required: false }),
    scheduled_at: Property.ShortText({ displayName: 'Scheduled At', description: 'Optional ISO datetime at least 5 minutes in the future.', required: false }),
  },
  async run(context) {
    return mastodonRequest(context.auth, '/api/v1/statuses', {
      method: 'POST',
      form: true,
      body: context.propsValue as Record<string, unknown>,
    })
  },
})

const updateStatus = createAction({
  name: 'update_status',
  displayName: 'Update Status',
  description: 'Edit an existing Mastodon status by ID.',
  requireAuth: true,
  props: {
    status_id: Property.ShortText({ displayName: 'Status ID', required: true }),
    status: Property.LongText({ displayName: 'Status Text', required: true }),
    sensitive: Property.Checkbox({ displayName: 'Sensitive Media', required: false }),
    spoiler_text: Property.ShortText({ displayName: 'Content Warning', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
  },
  async run(context) {
    const { status_id, ...body } = context.propsValue as Record<string, unknown>
    return mastodonRequest(context.auth, `/api/v1/statuses/${status_id}`, { method: 'PUT', form: true, body })
  },
})

const deleteStatus = createAction({
  name: 'delete_status',
  displayName: 'Delete Status',
  description: 'Delete a Mastodon status by exact status ID.',
  requireAuth: true,
  props: {
    status_id: Property.ShortText({ displayName: 'Status ID', required: true }),
  },
  async run(context) {
    const { status_id } = context.propsValue as { status_id: string }
    return mastodonRequest(context.auth, `/api/v1/statuses/${status_id}`, { method: 'DELETE' })
  },
})

const getStatus = createAction({
  name: 'get_status',
  displayName: 'Get Status',
  description: 'Get a Mastodon status by ID.',
  requireAuth: true,
  props: {
    status_id: Property.ShortText({ displayName: 'Status ID', required: true }),
  },
  async run(context) {
    const { status_id } = context.propsValue as { status_id: string }
    return mastodonRequest(context.auth, `/api/v1/statuses/${status_id}`)
  },
})

const search = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search statuses, accounts, or hashtags on the connected Mastodon instance.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Statuses', value: 'statuses' },
          { label: 'Accounts', value: 'accounts' },
          { label: 'Hashtags', value: 'hashtags' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    resolve: Property.Checkbox({ displayName: 'Resolve Remote Results', required: false, defaultValue: false }),
  },
  async run(context) {
    const { query, type, limit, resolve } = context.propsValue as Record<string, unknown>
    return mastodonRequest(context.auth, '/api/v2/search', {
      query: { q: query, type, limit: Math.min(Number(limit) || 20, 40), resolve },
    })
  },
})

const listHomeTimeline = createAction({
  name: 'list_home_timeline',
  displayName: 'List Home Timeline',
  description: 'List recent statuses from the authenticated account home timeline.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    max_id: Property.ShortText({ displayName: 'Max ID', description: 'Return results older than this status ID.', required: false }),
    since_id: Property.ShortText({ displayName: 'Since ID', description: 'Return results newer than this status ID.', required: false }),
  },
  async run(context) {
    const { limit, max_id, since_id } = context.propsValue as Record<string, unknown>
    return mastodonRequest(context.auth, '/api/v1/timelines/home', {
      query: { limit: Math.min(Number(limit) || 20, 40), max_id, since_id },
    })
  },
})

const listAccountStatuses = createAction({
  name: 'list_account_statuses',
  displayName: 'List Account Statuses',
  description: 'List statuses posted by a Mastodon account.',
  requireAuth: true,
  props: {
    account_id: Property.ShortText({ displayName: 'Account ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    exclude_replies: Property.Checkbox({ displayName: 'Exclude Replies', required: false, defaultValue: false }),
    exclude_reblogs: Property.Checkbox({ displayName: 'Exclude Boosts', required: false, defaultValue: false }),
    max_id: Property.ShortText({ displayName: 'Max ID', required: false }),
    since_id: Property.ShortText({ displayName: 'Since ID', required: false }),
  },
  async run(context) {
    const { account_id, limit, exclude_replies, exclude_reblogs, max_id, since_id } = context.propsValue as Record<string, unknown>
    return mastodonRequest(context.auth, `/api/v1/accounts/${account_id}/statuses`, {
      query: { limit: Math.min(Number(limit) || 20, 40), exclude_replies, exclude_reblogs, max_id, since_id },
    })
  },
})

const getAccount = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a Mastodon account profile by account ID.',
  requireAuth: true,
  props: {
    account_id: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const { account_id } = context.propsValue as { account_id: string }
    return mastodonRequest(context.auth, `/api/v1/accounts/${account_id}`)
  },
})

function statusInteractionAction(name: string, displayName: string, description: string, endpoint: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      status_id: Property.ShortText({ displayName: 'Status ID', required: true }),
    },
    async run(context) {
      const { status_id } = context.propsValue as { status_id: string }
      return mastodonRequest(context.auth, `/api/v1/statuses/${status_id}/${endpoint}`, { method: 'POST' })
    },
  })
}

const favouriteStatus = statusInteractionAction('favourite_status', 'Favourite Status', 'Favourite a Mastodon status by ID.', 'favourite')
const unfavouriteStatus = statusInteractionAction('unfavourite_status', 'Unfavourite Status', 'Remove a favourite from a Mastodon status by ID.', 'unfavourite')
const boostStatus = statusInteractionAction('boost_status', 'Boost Status', 'Boost a Mastodon status by ID.', 'reblog')
const unboostStatus = statusInteractionAction('unboost_status', 'Unboost Status', 'Remove a boost from a Mastodon status by ID.', 'unreblog')

const newHomeStatus = createTrigger({
  name: 'new_home_status',
  displayName: 'New Home Timeline Status',
  description: 'Triggers when a new status appears in the authenticated account home timeline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const statuses = await mastodonRequest(context.auth, '/api/v1/timelines/home', { query: { limit: 1 } })
    const latest = Array.isArray(statuses) ? statuses[0]?.id : undefined
    await context.store.put('lastSeenStatusId', latest ?? '')
  },
  async onDisable(context) {
    await context.store.delete('lastSeenStatusId')
  },
  async run(context) {
    const lastSeenStatusId = (await context.store.get('lastSeenStatusId')) as string | null
    const query = lastSeenStatusId ? { since_id: lastSeenStatusId, limit: 40 } : { limit: 1 }
    const statuses = await mastodonRequest(context.auth, '/api/v1/timelines/home', { query })
    const items = Array.isArray(statuses) ? statuses : []
    if (items[0]?.id) await context.store.put('lastSeenStatusId', items[0].id)
    return items.reverse()
  },
})

export const mastodon = createPiece({
  displayName: 'Mastodon',
  description: 'Publish, search, and monitor statuses on Mastodon-compatible servers.',
  logoUrl: 'https://weavz.io/integrations/mastodon.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING],
  auth: mastodonAuth,
  actions: [
    createStatus,
    updateStatus,
    deleteStatus,
    getStatus,
    search,
    listHomeTimeline,
    listAccountStatuses,
    getAccount,
    favouriteStatus,
    unfavouriteStatus,
    boostStatus,
    unboostStatus,
  ],
  triggers: [newHomeStatus],
})
