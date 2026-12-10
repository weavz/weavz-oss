import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const GRAPHQL_URL = 'https://api.slab.com/graphql'

function getToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth
  const value = auth as { value?: unknown }
  if (typeof value?.value === 'string' && value.value.trim()) return value.value
  throw new Error('Slab API token is required.')
}

async function slabGraphql(token: string, query: string, variables?: JsonObject): Promise<unknown> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: variables ?? {},
    }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Slab API error (${response.status}): ${text || response.statusText}`)
  const body = text ? JSON.parse(text) : null
  if (body?.errors?.length) throw new Error(`Slab GraphQL error: ${JSON.stringify(body.errors)}`)
  return body
}

function optionalJson(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

const LIST_POSTS_QUERY = `
query ListPosts($first: Int, $after: String) {
  posts(first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      title
      updatedAt
      publishedAt
      url
    }
  }
}
`

const GET_POST_QUERY = `
query GetPost($id: ID!) {
  post(id: $id) {
    id
    title
    content
    updatedAt
    publishedAt
    url
  }
}
`

const SEARCH_POSTS_QUERY = `
query SearchPosts($query: String!, $first: Int) {
  search(query: $query, first: $first) {
    nodes {
      ... on Post {
        id
        title
        updatedAt
        publishedAt
        url
      }
    }
  }
}
`

const CREATE_POST_MUTATION = `
mutation CreatePost($input: PostCreateInput!) {
  createPost(input: $input) {
    post {
      id
      title
      url
    }
  }
}
`

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List Slab posts visible to the Slab Bot user.',
  requireAuth: true,
  props: {
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const { first, after } = context.propsValue as { first?: number; after?: string }
    return slabGraphql(getToken(context.auth), LIST_POSTS_QUERY, { first: first ?? 25, after })
  },
})

const getPostAction = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get one Slab post by ID.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    const { postId } = context.propsValue as { postId: string }
    return slabGraphql(getToken(context.auth), GET_POST_QUERY, { id: postId })
  },
})

const searchPostsAction = createAction({
  name: 'search_posts',
  displayName: 'Search Posts',
  description: 'Search Slab posts visible to the Slab Bot user.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { query, first } = context.propsValue as { query: string; first?: number }
    return slabGraphql(getToken(context.auth), SEARCH_POSTS_QUERY, { query, first: first ?? 10 })
  },
})

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a Slab post using the official GraphQL mutation input shape.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    topicId: Property.ShortText({ displayName: 'Topic ID', required: false }),
    extraInput: Property.Json({ displayName: 'Additional Input Fields', description: 'Optional extra PostCreateInput fields supported by your Slab API version.', required: false }),
  },
  async run(context) {
    const { title, content, topicId, extraInput } = context.propsValue as {
      title: string
      content: string
      topicId?: string
      extraInput?: JsonObject
    }
    return slabGraphql(getToken(context.auth), CREATE_POST_MUTATION, {
      input: {
        title,
        content,
        ...(topicId ? { topicId } : {}),
        ...(optionalJson(extraInput) ?? {}),
      },
    })
  },
})

const graphqlAction = createAction({
  name: 'graphql',
  displayName: 'GraphQL Query',
  description: 'Run a Slab GraphQL query or mutation with explicit variables.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query', required: true }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
  },
  async run(context) {
    const { query, variables } = context.propsValue as { query: string; variables?: JsonObject }
    return slabGraphql(getToken(context.auth), query, optionalJson(variables))
  },
})

const postPublishedTrigger = createTrigger({
  name: 'post_published',
  displayName: 'Post Published',
  description: 'Receive Slab webhook events after configuring this Weavz webhook URL in Slab Developer settings.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    type: 'post.published',
    post: { id: 'post-id', title: 'Launch plan', url: 'https://example.slab.com/posts/launch-plan' },
    createdAt: '2026-06-21T00:00:00.000Z',
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const slab = createPiece({
  displayName: 'Slab',
  description: 'Team knowledge hub with GraphQL API and webhooks',
  logoUrl: 'https://weavz.io/integrations/slab.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Slab API token from Admin Developer settings. Slab API access requires a Business or Enterprise plan.',
    required: true,
  }),
  actions: [listPostsAction, getPostAction, searchPostsAction, createPostAction, graphqlAction],
  triggers: [postPublishedTrigger],
})
