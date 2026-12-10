import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// WordPress — Create and manage content on WordPress sites
// ============================================================================

// --- Auth ---

const wordpressAuth = PieceAuth.CustomAuth({
  displayName: 'WordPress Basic Auth',
  required: true,
  props: {
    websiteUrl: Property.ShortText({ displayName: 'Website URL', description: 'Your WordPress site URL (e.g. https://yourblog.com)', required: true }),
    username: Property.ShortText({ displayName: 'Username', description: 'WordPress username', required: true }),
    password: PieceAuth.SecretText({ displayName: 'Application Password', description: 'WordPress application password', required: true }),
  },
})

// --- Helpers ---

function getAuth(context: { auth: unknown }): { websiteUrl: string; username: string; password: string; baseUrl: string; token: string } {
  const auth = context.auth as { websiteUrl: string; username: string; password: string }
  const websiteUrl = auth.websiteUrl.replace(/\/+$/, '')
  const baseUrl = `${websiteUrl}/wp-json/wp/v2`
  const token = btoa(`${auth.username}:${auth.password}`)
  return { websiteUrl, username: auth.username, password: auth.password, baseUrl, token }
}

async function wpRequest(baseUrl: string, token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`WordPress API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function wpPaginatedFetch(baseUrl: string, token: string, path: string, maxItems = 200): Promise<any[]> {
  const MAX_PAGES = 2
  const PER_PAGE = 100
  const results: any[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const data = await wpRequest(baseUrl, token, `${path}${sep}per_page=${PER_PAGE}&page=${page}`)
    const items = Array.isArray(data) ? data : []
    results.push(...items)
    if (items.length < PER_PAGE || results.length >= maxItems) break
  }
  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const authorDropdown = Property.Dropdown({
  displayName: 'Author',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth?.websiteUrl) return { disabled: true, placeholder: 'Connect WordPress first', options: [] }
    const { baseUrl, token } = getAuth({ auth })
    const users = await wpRequest(baseUrl, token, '/users?per_page=100')
    return {
      disabled: false,
      options: (Array.isArray(users) ? users : []).map((u: any) => ({ label: u.name, value: u.id })),
    }
  },
} as any)

const categoryDropdown = Property.Dropdown({
  displayName: 'Categories',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth?.websiteUrl) return { disabled: true, placeholder: 'Connect WordPress first', options: [] }
    const { baseUrl, token } = getAuth({ auth })
    const categories = await wpPaginatedFetch(baseUrl, token, '/categories')
    return {
      disabled: false,
      options: categories.map((c: any) => ({ label: c.name, value: c.id })),
    }
  },
} as any)

const tagDropdown = Property.Dropdown({
  displayName: 'Tags',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth?.websiteUrl) return { disabled: true, placeholder: 'Connect WordPress first', options: [] }
    const { baseUrl, token } = getAuth({ auth })
    const tags = await wpPaginatedFetch(baseUrl, token, '/tags')
    return {
      disabled: false,
      options: tags.map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

// ============================================================================
// Actions (7)
// ============================================================================

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a new WordPress post',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'HTML content', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      defaultValue: 'draft',
      options: { options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Publish', value: 'publish' },
        { label: 'Pending', value: 'pending' },
        { label: 'Private', value: 'private' },
      ] },
    }),
    author: authorDropdown,
    categories: categoryDropdown,
    tags: tagDropdown,
    featured_media: Property.Number({ displayName: 'Featured Media ID', description: 'Media ID for featured image', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { title, content, status, author, categories, tags, featured_media } = context.propsValue as any
    const body: Record<string, unknown> = { title, content, status }
    if (author) body.author = author
    if (categories) body.categories = Array.isArray(categories) ? categories : [categories]
    if (tags) body.tags = Array.isArray(tags) ? tags : [tags]
    if (featured_media) body.featured_media = featured_media
    return wpRequest(baseUrl, token, '/posts', 'POST', body)
  },
})

const updatePostAction = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update an existing WordPress post',
  requireAuth: true,
  props: {
    post_id: Property.Number({ displayName: 'Post ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    content: Property.LongText({ displayName: 'Content', description: 'HTML content', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Publish', value: 'publish' },
        { label: 'Pending', value: 'pending' },
        { label: 'Private', value: 'private' },
      ] },
    }),
    categories: categoryDropdown,
    tags: tagDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { post_id, title, content, status, categories, tags } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (title) body.title = title
    if (content) body.content = content
    if (status) body.status = status
    if (categories) body.categories = Array.isArray(categories) ? categories : [categories]
    if (tags) body.tags = Array.isArray(tags) ? tags : [tags]
    return wpRequest(baseUrl, token, `/posts/${post_id}`, 'PATCH', body)
  },
})

const getPostAction = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a WordPress post by ID',
  requireAuth: true,
  props: {
    post_id: Property.Number({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { post_id } = context.propsValue as any
    return wpRequest(baseUrl, token, `/posts/${post_id}`)
  },
})

const createPageAction = createAction({
  name: 'create_page',
  displayName: 'Create Page',
  description: 'Create a new WordPress page',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'HTML content', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      defaultValue: 'draft',
      options: { options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Publish', value: 'publish' },
        { label: 'Pending', value: 'pending' },
        { label: 'Private', value: 'private' },
      ] },
    }),
    parent: Property.Number({ displayName: 'Parent Page ID', description: 'Parent page ID', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { title, content, status, parent } = context.propsValue as any
    const body: Record<string, unknown> = { title, content, status }
    if (parent) body.parent = parent
    return wpRequest(baseUrl, token, '/pages', 'POST', body)
  },
})

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List WordPress posts with optional filters',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Any', value: 'any' },
        { label: 'Publish', value: 'publish' },
        { label: 'Draft', value: 'draft' },
        { label: 'Pending', value: 'pending' },
        { label: 'Private', value: 'private' },
      ] },
    }),
    categories: Property.ShortText({ displayName: 'Categories', description: 'Comma-separated category IDs', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tag IDs', required: false }),
    author: authorDropdown,
    per_page: Property.Number({ displayName: 'Per Page', description: 'Number of posts to return', required: false, defaultValue: 20 }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search query', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { status, categories, tags, author, per_page, search } = context.propsValue as any
    const params = new URLSearchParams()
    if (status && status !== 'any') params.set('status', status)
    if (categories) params.set('categories', categories)
    if (tags) params.set('tags', tags)
    if (author) params.set('author', String(author))
    if (per_page) params.set('per_page', String(per_page))
    if (search) params.set('search', search)
    const query = params.toString()
    return wpRequest(baseUrl, token, `/posts${query ? '?' + query : ''}`)
  },
})

const searchContentAction = createAction({
  name: 'search_content',
  displayName: 'Search Content',
  description: 'Search WordPress posts or pages',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search Query', description: 'Search query', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Content Type',
      required: true,
      defaultValue: 'post',
      options: { options: [
        { label: 'Post', value: 'post' },
        { label: 'Page', value: 'page' },
      ] },
    }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Number of results to return', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { search, type, per_page } = context.propsValue as any
    const endpoint = type === 'page' ? '/pages' : '/posts'
    const params = new URLSearchParams({ search, per_page: String(per_page || 20) })
    return wpRequest(baseUrl, token, `${endpoint}?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the WordPress REST API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'API path relative to /wp-json/wp/v2, e.g. /posts/123', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'JSON request body', required: false }),
    query_params: Property.LongText({ displayName: 'Query Parameters', description: 'JSON query parameters', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params) {
      try {
        const parsed = typeof query_params === 'string' ? JSON.parse(query_params) : query_params
        const params = new URLSearchParams(parsed)
        fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
      } catch {
        throw new Error('Invalid JSON in query parameters')
      }
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      parsedBody = typeof body === 'string' ? JSON.parse(body) : body
    }
    return wpRequest(baseUrl, token, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (2 — Polling)
// ============================================================================

const newPostTrigger = createTrigger({
  name: 'new_post',
  displayName: 'New Post',
  description: 'Triggers when a new post is created',
  type: TriggerStrategy.POLLING,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      defaultValue: 'publish',
      options: { options: [
        { label: 'Any', value: 'any' },
        { label: 'Publish', value: 'publish' },
        { label: 'Draft', value: 'draft' },
        { label: 'Pending', value: 'pending' },
        { label: 'Private', value: 'private' },
      ] },
    }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { status } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const params = new URLSearchParams({
      after: lastPoll,
      orderby: 'date',
      order: 'desc',
      per_page: '20',
    })
    if (status && status !== 'any') params.set('status', status)

    const posts = await wpRequest(baseUrl, token, `/posts?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(posts) ? posts : [])
      .filter((p: any) => new Date(p.date_gmt + 'Z') > new Date(lastPoll))
  },
})

const newPageTrigger = createTrigger({
  name: 'new_page',
  displayName: 'New Page',
  description: 'Triggers when a new page is created',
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
    const { baseUrl, token } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const params = new URLSearchParams({
      after: lastPoll,
      orderby: 'date',
      order: 'desc',
      per_page: '20',
    })

    const pages = await wpRequest(baseUrl, token, `/pages?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(pages) ? pages : [])
      .filter((p: any) => new Date(p.date_gmt + 'Z') > new Date(lastPoll))
  },
})

// ============================================================================
// Export
// ============================================================================

export const wordpress = createPiece({
  displayName: 'WordPress',
  description: 'Create and manage content on WordPress sites',
  logoUrl: 'https://weavz.io/integrations/wordpress.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: wordpressAuth,
  actions: [
    createPostAction,
    updatePostAction,
    getPostAction,
    createPageAction,
    listPostsAction,
    searchContentAction,
    customApiCallAction,
  ],
  triggers: [
    newPostTrigger,
    newPageTrigger,
  ],
})
