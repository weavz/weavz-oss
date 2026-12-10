import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type BlueskyAuth = {
  serviceUrl?: string
  identifier: string
  password: string
}

type BlueskySession = {
  did: string
  handle: string
  accessJwt: string
}

function normalizeServiceUrl(raw?: string): string {
  return normalizePublicHttpsServiceUrl(raw, 'Bluesky service URL', 'https://bsky.social')
}

async function createSession(auth: unknown): Promise<{ serviceUrl: string; session: BlueskySession }> {
  const value = auth as BlueskyAuth
  if (!value?.identifier || !value?.password) {
    throw new Error('Bluesky identifier and app password are required')
  }
  const serviceUrl = normalizeServiceUrl(value.serviceUrl)
  const response = await fetch(`${serviceUrl}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: value.identifier, password: value.password }),
  })
  const data = await response.json() as any
  if (!response.ok) {
    throw new Error(`Bluesky session error (${response.status}): ${data?.message || data?.error || response.statusText}`)
  }
  return { serviceUrl, session: data as BlueskySession }
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const url = new URL(`https://bsky.local${path}`)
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

async function blueskyRequest(
  auth: unknown,
  nsid: string,
  options: { method?: string; query?: Record<string, unknown>; body?: Record<string, unknown> } = {}
): Promise<any> {
  const { serviceUrl, session } = await createSession(auth)
  const method = options.method ?? 'GET'
  const path = `/xrpc/${nsid}`
  const response = await fetch(`${serviceUrl}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.accessJwt}`,
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Bluesky API error (${response.status}): ${data?.message || data?.error || text || response.statusText}`)
  }
  return data
}

function parseAtUri(uri: string): { repo: string; collection: string; rkey: string } {
  const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri)
  if (!match) throw new Error('Expected AT URI in the form at://did-or-handle/collection/rkey')
  return { repo: match[1], collection: match[2], rkey: match[3] }
}

const blueskyAuth = PieceAuth.CustomAuth({
  displayName: 'Bluesky App Password',
  description: 'Connect with a Bluesky handle or email and an app password from Bluesky account settings.',
  required: true,
  props: {
    serviceUrl: Property.ShortText({
      displayName: 'Service URL',
      description: 'Personal Data Server URL. Leave empty to use https://bsky.social.',
      required: false,
      defaultValue: 'https://bsky.social',
    }),
    identifier: Property.ShortText({
      displayName: 'Identifier',
      description: 'Bluesky handle or email address.',
      required: true,
    }),
    password: PieceAuth.SecretText({
      displayName: 'App Password',
      description: 'Bluesky app password.',
      required: true,
    }),
  },
})

const createPost = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a Bluesky feed post.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    languages: Property.ShortText({ displayName: 'Languages', description: 'Optional comma-separated BCP 47 language tags.', required: false }),
    reply_root_uri: Property.ShortText({ displayName: 'Reply Root URI', required: false }),
    reply_root_cid: Property.ShortText({ displayName: 'Reply Root CID', required: false }),
    reply_parent_uri: Property.ShortText({ displayName: 'Reply Parent URI', required: false }),
    reply_parent_cid: Property.ShortText({ displayName: 'Reply Parent CID', required: false }),
  },
  async run(context) {
    const { session } = await createSession(context.auth)
    const { text, languages, reply_root_uri, reply_root_cid, reply_parent_uri, reply_parent_cid } = context.propsValue as Record<string, string | undefined>
    const record: Record<string, unknown> = {
      $type: 'app.bsky.feed.post',
      text,
      createdAt: new Date().toISOString(),
    }
    if (languages) record.langs = languages.split(',').map(lang => lang.trim()).filter(Boolean)
    if (reply_root_uri && reply_root_cid && reply_parent_uri && reply_parent_cid) {
      record.reply = {
        root: { uri: reply_root_uri, cid: reply_root_cid },
        parent: { uri: reply_parent_uri, cid: reply_parent_cid },
      }
    }
    return blueskyRequest(context.auth, 'com.atproto.repo.createRecord', {
      method: 'POST',
      body: { repo: session.did, collection: 'app.bsky.feed.post', record },
    })
  },
})

const deleteRecord = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a Bluesky/AT Protocol record by exact AT URI or repo, collection, and record key.',
  requireAuth: true,
  props: {
    at_uri: Property.ShortText({ displayName: 'AT URI', description: 'Optional full AT URI, for example at://did/app.bsky.feed.post/rkey.', required: false }),
    repo: Property.ShortText({ displayName: 'Repo DID or Handle', required: false }),
    collection: Property.ShortText({ displayName: 'Collection', required: false, defaultValue: 'app.bsky.feed.post' }),
    rkey: Property.ShortText({ displayName: 'Record Key', required: false }),
  },
  async run(context) {
    const { session } = await createSession(context.auth)
    const props = context.propsValue as Record<string, string | undefined>
    const parsed = props.at_uri ? parseAtUri(props.at_uri) : undefined
    const repo = parsed?.repo || props.repo || session.did
    const collection = parsed?.collection || props.collection || 'app.bsky.feed.post'
    const rkey = parsed?.rkey || props.rkey
    if (!rkey) throw new Error('Record key is required when AT URI is not provided')
    return blueskyRequest(context.auth, 'com.atproto.repo.deleteRecord', {
      method: 'POST',
      body: { repo, collection, rkey },
    })
  },
})

const searchPosts = createAction({
  name: 'search_posts',
  displayName: 'Search Posts',
  description: 'Search public Bluesky posts.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    author: Property.ShortText({ displayName: 'Author', description: 'Optional handle or DID to filter results.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { query, author, limit, cursor } = context.propsValue as Record<string, unknown>
    return blueskyRequest(context.auth, 'app.bsky.feed.searchPosts', {
      query: { q: query, author, limit: Math.min(Number(limit) || 25, 100), cursor },
    })
  },
})

const getPostThread = createAction({
  name: 'get_post_thread',
  displayName: 'Get Post Thread',
  description: 'Get a Bluesky post thread by post AT URI.',
  requireAuth: true,
  props: {
    uri: Property.ShortText({ displayName: 'Post AT URI', required: true }),
    depth: Property.Number({ displayName: 'Depth', required: false, defaultValue: 6 }),
    parent_height: Property.Number({ displayName: 'Parent Height', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { uri, depth, parent_height } = context.propsValue as Record<string, unknown>
    return blueskyRequest(context.auth, 'app.bsky.feed.getPostThread', {
      query: { uri, depth, parentHeight: parent_height },
    })
  },
})

const listAuthorFeed = createAction({
  name: 'list_author_feed',
  displayName: 'List Author Feed',
  description: 'List posts from a Bluesky author feed.',
  requireAuth: true,
  props: {
    actor: Property.ShortText({ displayName: 'Actor', description: 'Handle or DID.', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { actor, limit, cursor } = context.propsValue as Record<string, unknown>
    return blueskyRequest(context.auth, 'app.bsky.feed.getAuthorFeed', {
      query: { actor, limit: Math.min(Number(limit) || 25, 100), cursor },
    })
  },
})

const getProfile = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get a Bluesky profile by handle or DID.',
  requireAuth: true,
  props: {
    actor: Property.ShortText({ displayName: 'Actor', required: true }),
  },
  async run(context) {
    const { actor } = context.propsValue as { actor: string }
    return blueskyRequest(context.auth, 'app.bsky.actor.getProfile', { query: { actor } })
  },
})

const likePost = createAction({
  name: 'like_post',
  displayName: 'Like Post',
  description: 'Like a Bluesky post by AT URI and CID.',
  requireAuth: true,
  props: {
    uri: Property.ShortText({ displayName: 'Post AT URI', required: true }),
    cid: Property.ShortText({ displayName: 'Post CID', required: true }),
  },
  async run(context) {
    const { session } = await createSession(context.auth)
    const { uri, cid } = context.propsValue as { uri: string; cid: string }
    return blueskyRequest(context.auth, 'com.atproto.repo.createRecord', {
      method: 'POST',
      body: {
        repo: session.did,
        collection: 'app.bsky.feed.like',
        record: {
          $type: 'app.bsky.feed.like',
          subject: { uri, cid },
          createdAt: new Date().toISOString(),
        },
      },
    })
  },
})

const newAuthorPost = createTrigger({
  name: 'new_author_post',
  displayName: 'New Author Post',
  description: 'Triggers when a Bluesky author publishes a new post.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    actor: Property.ShortText({ displayName: 'Actor', description: 'Handle or DID to monitor.', required: true }),
  },
  sampleData: {
    post: {
      uri: 'at://did:plc:example/app.bsky.feed.post/3example',
      cid: 'bafyexample',
      record: { text: 'Hello Bluesky', createdAt: '2026-06-21T12:00:00.000Z' },
    },
  },
  async onEnable(context) {
    const { actor } = context.propsValue as { actor: string }
    const feed = await blueskyRequest(context.auth, 'app.bsky.feed.getAuthorFeed', { query: { actor, limit: 1 } })
    await context.store.put('lastPostUri', feed?.feed?.[0]?.post?.uri ?? '')
  },
  async onDisable(context) {
    await context.store.delete('lastPostUri')
  },
  async run(context) {
    const { actor } = context.propsValue as { actor: string }
    const lastPostUri = (await context.store.get('lastPostUri')) as string | null
    const feed = await blueskyRequest(context.auth, 'app.bsky.feed.getAuthorFeed', { query: { actor, limit: 50 } })
    const items = Array.isArray(feed?.feed) ? feed.feed : []
    if (items[0]?.post?.uri) await context.store.put('lastPostUri', items[0].post.uri)
    if (!lastPostUri) return []
    const newItems = []
    for (const item of items) {
      if (item?.post?.uri === lastPostUri) break
      newItems.push(item)
    }
    return newItems.reverse()
  },
})

export const bluesky = createPiece({
  displayName: 'Bluesky',
  description: 'Publish, search, and monitor Bluesky posts through the AT Protocol API.',
  logoUrl: 'https://weavz.io/integrations/bluesky.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING],
  auth: blueskyAuth,
  actions: [createPost, deleteRecord, searchPosts, getPostThread, listAuthorFeed, getProfile, likePost],
  triggers: [newAuthorPost],
})
