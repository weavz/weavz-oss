import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type DiscourseAuth = {
  siteUrl: string
  apiKey: string
  apiUsername: string
}

function normalizeSiteUrl(raw: string): string {
  return normalizePublicHttpsServiceUrl(raw, 'Discourse site URL')
}

function getAuth(auth: unknown): { baseUrl: string; apiKey: string; apiUsername: string } {
  const value = auth as DiscourseAuth
  if (!value?.siteUrl || !value?.apiKey || !value?.apiUsername) {
    throw new Error('Discourse site URL, API key, and API username are required')
  }
  return {
    baseUrl: normalizeSiteUrl(value.siteUrl),
    apiKey: value.apiKey,
    apiUsername: value.apiUsername,
  }
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const url = new URL(`https://discourse.local${path}`)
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

async function discourseRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: Record<string, unknown>; body?: Record<string, unknown> } = {}
): Promise<any> {
  const { baseUrl, apiKey, apiUsername } = getAuth(auth)
  const method = options.method ?? 'GET'
  const response = await fetch(`${baseUrl}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      'Api-Key': apiKey,
      'Api-Username': apiUsername,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    const message = data?.errors?.join(', ') || data?.error || data?.message || text || response.statusText
    throw new Error(`Discourse API error (${response.status}): ${message}`)
  }
  return data
}

const discourseAuth = PieceAuth.CustomAuth({
  displayName: 'Discourse API Key',
  description: 'Connect with a Discourse API key and API username from the site admin panel.',
  required: true,
  props: {
    siteUrl: Property.ShortText({
      displayName: 'Site URL',
      description: 'Base URL of the Discourse site, for example https://meta.discourse.org.',
      required: true,
    }),
    apiUsername: Property.ShortText({
      displayName: 'API Username',
      description: 'Discourse username associated with the API key, or system for all-user keys.',
      required: true,
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Discourse API key.',
      required: true,
    }),
  },
})

const listLatestTopics = createAction({
  name: 'list_latest_topics',
  displayName: 'List Latest Topics',
  description: 'List latest Discourse topics.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { page } = context.propsValue as { page?: number }
    return discourseRequest(context.auth, '/latest.json', { query: { page: page ?? 0 } })
  },
})

const searchTopics = createAction({
  name: 'search_topics',
  displayName: 'Search Topics',
  description: 'Search Discourse topics and posts.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as { query: string }
    return discourseRequest(context.auth, '/search.json', { query: { q: query } })
  },
})

const getTopic = createAction({
  name: 'get_topic',
  displayName: 'Get Topic',
  description: 'Get a Discourse topic with posts by topic ID.',
  requireAuth: true,
  props: {
    topic_id: Property.Number({ displayName: 'Topic ID', required: true }),
  },
  async run(context) {
    const { topic_id } = context.propsValue as { topic_id: number }
    return discourseRequest(context.auth, `/t/${topic_id}.json`)
  },
})

const listCategories = createAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List Discourse categories.',
  requireAuth: true,
  props: {},
  async run(context) {
    return discourseRequest(context.auth, '/categories.json')
  },
})

const createTopic = createAction({
  name: 'create_topic',
  displayName: 'Create Topic',
  description: 'Create a new Discourse topic.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    raw: Property.LongText({ displayName: 'Body', required: true }),
    category: Property.Number({ displayName: 'Category ID', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional JSON array of tag names.', required: false }),
  },
  async run(context) {
    const { title, raw, category, tags } = context.propsValue as Record<string, unknown>
    return discourseRequest(context.auth, '/posts.json', {
      method: 'POST',
      body: { title, raw, category, tags, archetype: 'regular' },
    })
  },
})

const createReply = createAction({
  name: 'create_reply',
  displayName: 'Create Reply',
  description: 'Reply to an existing Discourse topic.',
  requireAuth: true,
  props: {
    topic_id: Property.Number({ displayName: 'Topic ID', required: true }),
    raw: Property.LongText({ displayName: 'Body', required: true }),
    reply_to_post_number: Property.Number({ displayName: 'Reply To Post Number', required: false }),
  },
  async run(context) {
    return discourseRequest(context.auth, '/posts.json', {
      method: 'POST',
      body: context.propsValue as Record<string, unknown>,
    })
  },
})

const updatePost = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update the raw body of a Discourse post by post ID.',
  requireAuth: true,
  props: {
    post_id: Property.Number({ displayName: 'Post ID', required: true }),
    raw: Property.LongText({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const { post_id, raw } = context.propsValue as { post_id: number; raw: string }
    return discourseRequest(context.auth, `/posts/${post_id}.json`, {
      method: 'PUT',
      body: { post: { raw } },
    })
  },
})

const deletePost = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a Discourse post by exact post ID.',
  requireAuth: true,
  props: {
    post_id: Property.Number({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    const { post_id } = context.propsValue as { post_id: number }
    return discourseRequest(context.auth, `/posts/${post_id}.json`, { method: 'DELETE' })
  },
})

const updateTopicStatus = createAction({
  name: 'update_topic_status',
  displayName: 'Update Topic Status',
  description: 'Open, close, archive, pin, or unlist a Discourse topic by exact topic ID.',
  requireAuth: true,
  props: {
    topic_id: Property.Number({ displayName: 'Topic ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: {
        options: [
          { label: 'Closed', value: 'closed' },
          { label: 'Archived', value: 'archived' },
          { label: 'Pinned', value: 'pinned' },
          { label: 'Visible', value: 'visible' },
        ],
      },
    }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: true, defaultValue: true }),
  },
  async run(context) {
    const { topic_id, status, enabled } = context.propsValue as { topic_id: number; status: string; enabled: boolean }
    return discourseRequest(context.auth, `/t/${topic_id}/status.json`, {
      method: 'PUT',
      body: { status, enabled },
    })
  },
})

const newTopic = createTrigger({
  name: 'new_topic',
  displayName: 'New Topic',
  description: 'Triggers when a new topic appears in the latest Discourse topics list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 123,
    title: 'Welcome to the community',
    created_at: '2026-06-21T12:00:00.000Z',
    posts_count: 1,
  },
  async onEnable(context) {
    const latest = await discourseRequest(context.auth, '/latest.json')
    const topics = latest?.topic_list?.topics ?? []
    await context.store.put('lastTopicId', topics[0]?.id ? String(topics[0].id) : '')
  },
  async onDisable(context) {
    await context.store.delete('lastTopicId')
  },
  async run(context) {
    const lastTopicId = (await context.store.get('lastTopicId')) as string | null
    const latest = await discourseRequest(context.auth, '/latest.json')
    const topics = latest?.topic_list?.topics ?? []
    if (topics[0]?.id) await context.store.put('lastTopicId', String(topics[0].id))
    if (!lastTopicId) return []
    const newItems = []
    for (const topic of topics) {
      if (String(topic.id) === lastTopicId) break
      newItems.push(topic)
    }
    return newItems.reverse()
  },
})

export const discourse = createPiece({
  displayName: 'Discourse',
  description: 'Manage Discourse community topics, posts, categories, and moderation status.',
  logoUrl: 'https://weavz.io/integrations/discourse.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: discourseAuth,
  actions: [
    listLatestTopics,
    searchTopics,
    getTopic,
    listCategories,
    createTopic,
    createReply,
    updatePost,
    deletePost,
    updateTopicStatus,
  ],
  triggers: [newTopic],
})
