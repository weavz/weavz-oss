import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const API_BASE = 'https://oauth.reddit.com'

function getAccessToken(auth: unknown): string {
  const value = auth as { access_token?: string }
  if (!value?.access_token) throw new Error('Reddit OAuth access token is required')
  return value.access_token
}

function normalizeSubreddit(input: string): string {
  return input.replace(/^\/?r\//, '').trim()
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const url = new URL(`https://reddit.local${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  return `${url.pathname}${url.search}`
}

async function redditRequest(
  auth: unknown,
  path: string,
  options: { method?: string; query?: Record<string, unknown>; form?: Record<string, unknown> } = {}
): Promise<any> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getAccessToken(auth)}`,
    'User-Agent': 'Weavz integrations/1.0',
    Accept: 'application/json',
  }
  let body: BodyInit | undefined
  if (options.form && method !== 'GET') {
    const form = new URLSearchParams()
    for (const [key, value] of Object.entries(options.form)) {
      if (value === undefined || value === null || value === '') continue
      form.set(key, String(value))
    }
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = form
  }

  const response = await fetch(`${API_BASE}${appendQuery(path, options.query)}`, { method, headers, body })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok || data?.json?.errors?.length) {
    const errors = data?.json?.errors?.map((error: unknown[]) => error.join(': ')).join(', ')
    throw new Error(`Reddit API error (${response.status}): ${errors || data?.message || text || response.statusText}`)
  }
  return data
}

const sortDropdown = Property.StaticDropdown({
  displayName: 'Sort',
  required: false,
  defaultValue: 'hot',
  options: {
    options: [
      { label: 'Hot', value: 'hot' },
      { label: 'New', value: 'new' },
      { label: 'Top', value: 'top' },
      { label: 'Rising', value: 'rising' },
      { label: 'Controversial', value: 'controversial' },
    ],
  },
})

const timeDropdown = Property.StaticDropdown({
  displayName: 'Time',
  required: false,
  defaultValue: 'week',
  options: {
    options: [
      { label: 'Hour', value: 'hour' },
      { label: 'Day', value: 'day' },
      { label: 'Week', value: 'week' },
      { label: 'Month', value: 'month' },
      { label: 'Year', value: 'year' },
      { label: 'All', value: 'all' },
    ],
  },
})

const listSubredditPosts = createAction({
  name: 'list_subreddit_posts',
  displayName: 'List Subreddit Posts',
  description: 'List posts from a subreddit.',
  requireAuth: true,
  props: {
    subreddit: Property.ShortText({ displayName: 'Subreddit', description: 'Subreddit name without r/.', required: true }),
    sort: sortDropdown,
    time: timeDropdown,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const { subreddit, sort, time, limit, after } = context.propsValue as Record<string, unknown>
    const sr = normalizeSubreddit(String(subreddit))
    const selectedSort = String(sort || 'hot')
    return redditRequest(context.auth, `/r/${sr}/${selectedSort}.json`, {
      query: { limit: Math.min(Number(limit) || 25, 100), after, t: time },
    })
  },
})

const searchSubreddit = createAction({
  name: 'search_subreddit',
  displayName: 'Search Subreddit',
  description: 'Search posts in a subreddit.',
  requireAuth: true,
  props: {
    subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: true }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'relevance',
      options: {
        options: [
          { label: 'Relevance', value: 'relevance' },
          { label: 'Hot', value: 'hot' },
          { label: 'Top', value: 'top' },
          { label: 'New', value: 'new' },
          { label: 'Comments', value: 'comments' },
        ],
      },
    }),
    time: timeDropdown,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { subreddit, query, sort, time, limit } = context.propsValue as Record<string, unknown>
    return redditRequest(context.auth, `/r/${normalizeSubreddit(String(subreddit))}/search.json`, {
      query: { q: query, restrict_sr: true, sort, t: time, limit: Math.min(Number(limit) || 25, 100) },
    })
  },
})

const getPostDetails = createAction({
  name: 'get_post_details',
  displayName: 'Get Post Details',
  description: 'Get a Reddit post and its comments by post ID.',
  requireAuth: true,
  props: {
    subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }),
    post_id: Property.ShortText({ displayName: 'Post ID', description: 'Base36 ID or t3_ fullname.', required: true }),
    comment_sort: Property.StaticDropdown({
      displayName: 'Comment Sort',
      required: false,
      defaultValue: 'confidence',
      options: {
        options: [
          { label: 'Best', value: 'confidence' },
          { label: 'Top', value: 'top' },
          { label: 'New', value: 'new' },
          { label: 'Old', value: 'old' },
          { label: 'Controversial', value: 'controversial' },
          { label: 'Q&A', value: 'qa' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Comment Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { subreddit, post_id, comment_sort, limit } = context.propsValue as Record<string, unknown>
    const cleanId = String(post_id).replace(/^t3_/, '')
    return redditRequest(context.auth, `/r/${normalizeSubreddit(String(subreddit))}/comments/${cleanId}.json`, {
      query: { sort: comment_sort, limit: Math.min(Number(limit) || 50, 500) },
    })
  },
})

const createTextPost = createAction({
  name: 'create_text_post',
  displayName: 'Create Text Post',
  description: 'Submit a self/text post to a subreddit.',
  requireAuth: true,
  props: {
    subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    nsfw: Property.Checkbox({ displayName: 'NSFW', required: false, defaultValue: false }),
    spoiler: Property.Checkbox({ displayName: 'Spoiler', required: false, defaultValue: false }),
    sendreplies: Property.Checkbox({ displayName: 'Send Replies', required: false, defaultValue: true }),
  },
  async run(context) {
    const { subreddit, title, text, nsfw, spoiler, sendreplies } = context.propsValue as Record<string, unknown>
    return redditRequest(context.auth, '/api/submit', {
      method: 'POST',
      form: {
        api_type: 'json',
        kind: 'self',
        sr: normalizeSubreddit(String(subreddit)),
        title,
        text,
        nsfw,
        spoiler,
        sendreplies,
      },
    })
  },
})

const createLinkPost = createAction({
  name: 'create_link_post',
  displayName: 'Create Link Post',
  description: 'Submit a link post to a subreddit.',
  requireAuth: true,
  props: {
    subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    url: Property.ShortText({ displayName: 'URL', required: true }),
    nsfw: Property.Checkbox({ displayName: 'NSFW', required: false, defaultValue: false }),
    spoiler: Property.Checkbox({ displayName: 'Spoiler', required: false, defaultValue: false }),
    sendreplies: Property.Checkbox({ displayName: 'Send Replies', required: false, defaultValue: true }),
  },
  async run(context) {
    const { subreddit, title, url, nsfw, spoiler, sendreplies } = context.propsValue as Record<string, unknown>
    return redditRequest(context.auth, '/api/submit', {
      method: 'POST',
      form: {
        api_type: 'json',
        kind: 'link',
        sr: normalizeSubreddit(String(subreddit)),
        title,
        url,
        nsfw,
        spoiler,
        sendreplies,
      },
    })
  },
})

const createComment = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Comment on a Reddit post or reply to a comment by exact thing ID.',
  requireAuth: true,
  props: {
    thing_id: Property.ShortText({ displayName: 'Thing ID', description: 'Post/comment fullname such as t3_abc123 or t1_def456.', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
  },
  async run(context) {
    const { thing_id, text } = context.propsValue as { thing_id: string; text: string }
    return redditRequest(context.auth, '/api/comment', {
      method: 'POST',
      form: { api_type: 'json', thing_id, text },
    })
  },
})

const editThing = createAction({
  name: 'edit_thing',
  displayName: 'Edit Post Or Comment',
  description: 'Edit a Reddit text post or comment by exact thing ID.',
  requireAuth: true,
  props: {
    thing_id: Property.ShortText({ displayName: 'Thing ID', description: 'Post/comment fullname such as t3_abc123 or t1_def456.', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
  },
  async run(context) {
    const { thing_id, text } = context.propsValue as { thing_id: string; text: string }
    return redditRequest(context.auth, '/api/editusertext', {
      method: 'POST',
      form: { api_type: 'json', thing_id, text },
    })
  },
})

const deleteThing = createAction({
  name: 'delete_thing',
  displayName: 'Delete Post Or Comment',
  description: 'Delete a Reddit post or comment by exact thing ID.',
  requireAuth: true,
  props: {
    thing_id: Property.ShortText({ displayName: 'Thing ID', description: 'Post/comment fullname such as t3_abc123 or t1_def456.', required: true }),
  },
  async run(context) {
    const { thing_id } = context.propsValue as { thing_id: string }
    return redditRequest(context.auth, '/api/del', { method: 'POST', form: { id: thing_id } })
  },
})

const reportThing = createAction({
  name: 'report_thing',
  displayName: 'Report Post Or Comment',
  description: 'Report a Reddit post or comment by exact thing ID.',
  requireAuth: true,
  props: {
    thing_id: Property.ShortText({ displayName: 'Thing ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: true }),
  },
  async run(context) {
    const { thing_id, reason } = context.propsValue as { thing_id: string; reason: string }
    return redditRequest(context.auth, '/api/report', {
      method: 'POST',
      form: { api_type: 'json', thing_id, reason },
    })
  },
})

const newSubredditPost = createTrigger({
  name: 'new_subreddit_post',
  displayName: 'New Subreddit Post',
  description: 'Triggers when a new post appears in a subreddit.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    subreddit: Property.ShortText({ displayName: 'Subreddit', required: true }),
  },
  sampleData: {
    kind: 't3',
    data: {
      id: 'abc123',
      name: 't3_abc123',
      title: 'New community post',
      created_utc: 1782043200,
    },
  },
  async onEnable(context) {
    const { subreddit } = context.propsValue as { subreddit: string }
    const listing = await redditRequest(context.auth, `/r/${normalizeSubreddit(subreddit)}/new.json`, { query: { limit: 1 } })
    await context.store.put('lastPostName', listing?.data?.children?.[0]?.data?.name ?? '')
  },
  async onDisable(context) {
    await context.store.delete('lastPostName')
  },
  async run(context) {
    const { subreddit } = context.propsValue as { subreddit: string }
    const lastPostName = (await context.store.get('lastPostName')) as string | null
    const listing = await redditRequest(context.auth, `/r/${normalizeSubreddit(subreddit)}/new.json`, { query: { limit: 100 } })
    const children = Array.isArray(listing?.data?.children) ? listing.data.children : []
    if (children[0]?.data?.name) await context.store.put('lastPostName', children[0].data.name)
    if (!lastPostName) return []
    const newItems = []
    for (const child of children) {
      if (child?.data?.name === lastPostName) break
      newItems.push(child)
    }
    return newItems.reverse()
  },
})

export const reddit = createPiece({
  displayName: 'Reddit',
  description: 'Read, publish, edit, delete, report, and monitor Reddit community posts and comments.',
  logoUrl: 'https://weavz.io/integrations/reddit.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Reddit OAuth2',
    description: 'Connect a Reddit account with OAuth2.',
    required: true,
    authUrl: 'https://www.reddit.com/api/v1/authorize',
    tokenUrl: 'https://www.reddit.com/api/v1/access_token',
    scope: ['identity', 'read', 'submit', 'edit', 'history', 'mysubreddits', 'report'],
  }),
  actions: [
    listSubredditPosts,
    searchSubreddit,
    getPostDetails,
    createTextPost,
    createLinkPost,
    createComment,
    editThing,
    deleteThing,
    reportThing,
  ],
  triggers: [newSubredditPost],
})
