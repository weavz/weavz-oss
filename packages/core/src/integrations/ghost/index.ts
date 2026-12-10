import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type GhostAuth = { adminUrl: string; adminApiKey: string }

function base64Url(value: string | Uint8Array) {
  const raw = typeof value === 'string'
    ? btoa(value)
    : btoa(String.fromCharCode(...value))
  return raw.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function hexToBytes(hex: string) {
  if (!/^[a-f0-9]+$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error('Invalid Ghost Admin API key secret. Expected a hex string after the colon.')
  }
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < hex.length; index += 2) {
    bytes[index / 2] = parseInt(hex.slice(index, index + 2), 16)
  }
  return bytes
}

async function createGhostJwt(adminApiKey: string): Promise<string> {
  const [id, secret] = adminApiKey.split(':')
  if (!id || !secret) throw new Error('Invalid Admin API Key format. Expected "id:secret".')

  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    hexToBytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )

  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id }))
  const payload = base64Url(JSON.stringify({ iat: now, exp: now + 300, aud: '/admin/' }))
  const data = `${header}.${payload}`

  const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data))
  return `${data}.${base64Url(new Uint8Array(signature))}`
}

async function ghostRequest(auth: GhostAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const token = await createGhostJwt(auth.adminApiKey)
  const baseUrl = auth.adminUrl.replace(/\/+$/, '')
  const response = await fetch(`${baseUrl}/ghost/api/admin${path}`, {
    method,
    headers: {
      'Authorization': `Ghost ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Ghost API error (${response.status}): ${error}`)
  }
  return response.json()
}

function buildGhostQuery(props: {
  limit?: number
  page?: number
  filter?: string
  order?: string
  include?: string
  formats?: string
}) {
  const params = new URLSearchParams()
  params.set('limit', String(Math.min(Math.max(Number(props.limit ?? 15), 1), 100)))
  params.set('page', String(Math.max(Number(props.page ?? 1), 1)))
  if (props.filter) params.set('filter', props.filter)
  if (props.order) params.set('order', props.order)
  if (props.include) params.set('include', props.include)
  if (props.formats) params.set('formats', props.formats)
  const query = params.toString()
  return query ? `?${query}` : ''
}

function ghostContentPath(path: string, useHtmlSource: boolean): string {
  if (!useHtmlSource) return path
  return `${path}${path.includes('?') ? '&' : '?'}source=html`
}

const postStatus = Property.StaticDropdown({
  displayName: 'Status',
  required: false,
  defaultValue: 'draft',
  options: {
    options: [
      { label: 'Draft', value: 'draft' },
      { label: 'Published', value: 'published' },
      { label: 'Scheduled', value: 'scheduled' },
    ],
  },
})

const optionalPostStatus = Property.StaticDropdown({
  displayName: 'Status',
  required: false,
  options: {
    options: [
      { label: 'Draft', value: 'draft' },
      { label: 'Published', value: 'published' },
      { label: 'Scheduled', value: 'scheduled' },
    ],
  },
})

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List Ghost posts with pagination, filtering, ordering, and optional related resources.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 15 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Ghost NQL filter, for example status:draft or tag:news.', required: false }),
    order: Property.ShortText({ displayName: 'Order', description: 'For example updated_at desc.', required: false }),
    include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated related resources, for example tags,authors.', required: false }),
    formats: Property.ShortText({ displayName: 'Formats', description: 'Comma-separated formats, for example html,lexical.', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, `/posts/${buildGhostQuery(context.propsValue as any)}`)
  },
})

const getPostAction = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a Ghost post by ID.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated related resources, for example tags,authors.', required: false }),
    formats: Property.ShortText({ displayName: 'Formats', description: 'Comma-separated formats, for example html,lexical.', required: false }),
  },
  async run(context) {
    const { postId, include, formats } = context.propsValue as unknown as { postId: string; include?: string; formats?: string }
    const params = new URLSearchParams()
    if (include) params.set('include', include)
    if (formats) params.set('formats', formats)
    const query = params.toString()
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, `/posts/${postId}/${query ? `?${query}` : ''}`)
  },
})

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a Ghost post. Publishing or scheduling requires explicit confirmation.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    html: Property.LongText({ displayName: 'HTML Content', required: false }),
    lexical: Property.Json({ displayName: 'Lexical Content', description: 'Optional Ghost Lexical JSON. If provided, it is sent instead of HTML.', required: false }),
    status: postStatus,
    slug: Property.ShortText({ displayName: 'Slug', required: false }),
    excerpt: Property.LongText({ displayName: 'Excerpt', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional Ghost tags array, for example [{"name":"News"}].', required: false }),
    scheduledAt: Property.ShortText({ displayName: 'Scheduled At', description: 'ISO timestamp when Status is Scheduled.', required: false }),
    confirmPublish: Property.Checkbox({ displayName: 'Confirm Publish/Schedule', description: 'Required when Status is Published or Scheduled.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { title, html, lexical, status, slug, excerpt, tags, scheduledAt, confirmPublish } = context.propsValue as unknown as {
      title: string
      html?: string
      lexical?: unknown
      status?: string
      slug?: string
      excerpt?: string
      tags?: unknown
      scheduledAt?: string
      confirmPublish?: boolean
    }
    const desiredStatus = status ?? 'draft'
    if ((desiredStatus === 'published' || desiredStatus === 'scheduled') && !confirmPublish) {
      throw new Error('Confirm Publish/Schedule must be checked before publishing or scheduling a post')
    }
    const post: Record<string, unknown> = { title, status: desiredStatus }
    if (lexical) post.lexical = lexical
    else if (html) post.html = html
    if (slug) post.slug = slug
    if (excerpt) post.excerpt = excerpt
    if (tags) post.tags = tags
    if (scheduledAt) post.published_at = scheduledAt
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, ghostContentPath('/posts/', !!html && !lexical), 'POST', { posts: [post] })
  },
})

const updatePostAction = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update a Ghost post. The current updated_at value is required by Ghost to avoid overwriting stale content.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    updatedAt: Property.ShortText({ displayName: 'Current Updated At', description: 'Current post updated_at timestamp from Get/List Post.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    html: Property.LongText({ displayName: 'HTML Content', required: false }),
    lexical: Property.Json({ displayName: 'Lexical Content', required: false }),
    status: optionalPostStatus,
    slug: Property.ShortText({ displayName: 'Slug', required: false }),
    excerpt: Property.LongText({ displayName: 'Excerpt', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional Ghost tags array.', required: false }),
    confirmPublish: Property.Checkbox({ displayName: 'Confirm Publish/Schedule', description: 'Required when Status is Published or Scheduled.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { postId, updatedAt, title, html, lexical, status, slug, excerpt, tags, confirmPublish } = context.propsValue as unknown as {
      postId: string
      updatedAt: string
      title?: string
      html?: string
      lexical?: unknown
      status?: string
      slug?: string
      excerpt?: string
      tags?: unknown
      confirmPublish?: boolean
    }
    if ((status === 'published' || status === 'scheduled') && !confirmPublish) {
      throw new Error('Confirm Publish/Schedule must be checked before publishing or scheduling a post')
    }
    const post: Record<string, unknown> = { updated_at: updatedAt }
    if (title) post.title = title
    if (lexical) post.lexical = lexical
    else if (html) post.html = html
    if (status) post.status = status
    if (slug) post.slug = slug
    if (excerpt) post.excerpt = excerpt
    if (tags) post.tags = tags
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, ghostContentPath(`/posts/${postId}/`, !!html && !lexical), 'PUT', { posts: [post] })
  },
})

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List Ghost pages with pagination and optional filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 15 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Ghost NQL filter.', required: false }),
    order: Property.ShortText({ displayName: 'Order', description: 'For example updated_at desc.', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, `/pages/${buildGhostQuery(context.propsValue as any)}`)
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Ghost tags for content organization.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Ghost NQL filter.', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, `/tags/${buildGhostQuery(context.propsValue as any)}`)
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List Ghost members with optional status filtering.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 15 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Ghost NQL filter, for example status:free.', required: false }),
    order: Property.ShortText({ displayName: 'Order', description: 'For example created_at desc.', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<GhostAuth>(context.auth, 'Ghost Admin API credentials')
    return ghostRequest(auth, `/members/${buildGhostQuery(context.propsValue as any)}`)
  },
})

export const ghost = createPiece({
  displayName: 'Ghost',
  description: 'Open-source publishing, CMS, and newsletter platform',
  logoUrl: 'https://weavz.io/integrations/ghost.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Ghost Admin API URL and Admin API key.',
    required: true,
    props: {
      adminUrl: Property.ShortText({ displayName: 'Admin URL', description: 'Your Ghost site URL, for example https://mysite.ghost.io.', required: true }),
      adminApiKey: PieceAuth.SecretText({ displayName: 'Admin API Key', description: 'Ghost Admin API key in id:secret format.', required: true }),
    },
  }),
  actions: [listPostsAction, getPostAction, createPostAction, updatePostAction, listPagesAction, listTagsAction, listMembersAction],
  triggers: [],
})
