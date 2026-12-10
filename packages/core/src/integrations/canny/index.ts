import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://canny.io/api/v1'

// Official Canny API docs checked 2026-06-21:
// https://developers.canny.io/api-reference

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function cannyRequest(auth: unknown, path: string, body: JsonObject = {}): Promise<unknown> {
  const apiKey = secretTextValue(auth, 'Canny API key')
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ apiKey, ...body }),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Canny API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listBoardsAction = createAction({
  name: 'list_boards',
  displayName: 'List Boards',
  description: 'List Canny boards.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cannyRequest(context.auth, '/boards/list')
  },
})

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List Canny posts with skip pagination and filters.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    authorId: Property.ShortText({ displayName: 'Author ID', required: false }),
    tagId: Property.ShortText({ displayName: 'Tag ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: { options: [
        { label: 'Newest', value: 'newest' },
        { label: 'Oldest', value: 'oldest' },
        { label: 'Score', value: 'score' },
        { label: 'Trending', value: 'trending' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cannyRequest(context.auth, '/posts/list', compact({
      boardID: props.boardId,
      status: props.status,
      authorID: props.authorId,
      tagID: props.tagId,
      limit: props.limit ?? 50,
      skip: props.skip ?? 0,
      sort: props.sort,
    }))
  },
})

const retrievePostAction = createAction({
  name: 'retrieve_post',
  displayName: 'Retrieve Post',
  description: 'Retrieve a Canny post by ID.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    const { postId } = context.propsValue as { postId: string }
    return cannyRequest(context.auth, '/posts/retrieve', { postID: postId })
  },
})

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a Canny post on a board.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    details: Property.LongText({ displayName: 'Details', required: false }),
    authorId: Property.ShortText({ displayName: 'Author ID', required: false }),
    authorEmail: Property.ShortText({ displayName: 'Author Email', required: false }),
    authorName: Property.ShortText({ displayName: 'Author Name', required: false }),
    by: Property.Json({ displayName: 'Created By User', description: 'Optional Canny user object for the creator.', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cannyRequest(context.auth, '/posts/create', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      boardID: props.boardId,
      title: props.title,
      details: props.details,
      authorID: props.authorId,
      authorEmail: props.authorEmail,
      authorName: props.authorName,
      by: parseJsonObject(props.by, 'Created By User'),
      customFields: parseJsonObject(props.customFields, 'Custom Fields'),
    }))
  },
})

const updatePostAction = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Update Canny post fields such as title, details, status, owner, eta, or category.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    details: Property.LongText({ displayName: 'Details', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', required: false }),
    eta: Property.ShortText({ displayName: 'ETA', required: false }),
    categoryId: Property.ShortText({ displayName: 'Category ID', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cannyRequest(context.auth, '/posts/update', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      postID: props.postId,
      title: props.title,
      details: props.details,
      status: props.status,
      ownerID: props.ownerId,
      eta: props.eta,
      categoryID: props.categoryId,
      customFields: parseJsonObject(props.customFields, 'Custom Fields'),
    }))
  },
})

const deletePostAction = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a Canny post by ID.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
  },
  async run(context) {
    const { postId } = context.propsValue as { postId: string }
    return cannyRequest(context.auth, '/posts/delete', { postID: postId })
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List comments for a Canny post.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cannyRequest(context.auth, '/comments/list', compact({
      postID: props.postId,
      limit: props.limit ?? 50,
      skip: props.skip ?? 0,
    }))
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create a comment on a Canny post.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    value: Property.LongText({ displayName: 'Comment', required: true }),
    authorId: Property.ShortText({ displayName: 'Author ID', required: false }),
    authorEmail: Property.ShortText({ displayName: 'Author Email', required: false }),
    authorName: Property.ShortText({ displayName: 'Author Name', required: false }),
    internal: Property.Checkbox({ displayName: 'Internal', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cannyRequest(context.auth, '/comments/create', compact({
      postID: props.postId,
      value: props.value,
      authorID: props.authorId,
      authorEmail: props.authorEmail,
      authorName: props.authorName,
      internal: props.internal,
    }))
  },
})

const createVoteAction = createAction({
  name: 'create_vote',
  displayName: 'Create Vote',
  description: 'Create a Canny vote for a post and voter.',
  requireAuth: true,
  props: {
    postId: Property.ShortText({ displayName: 'Post ID', required: true }),
    voterId: Property.ShortText({ displayName: 'Voter ID', required: false }),
    voterEmail: Property.ShortText({ displayName: 'Voter Email', required: false }),
    voterName: Property.ShortText({ displayName: 'Voter Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return cannyRequest(context.auth, '/votes/create', compact({
      postID: props.postId,
      voterID: props.voterId,
      voterEmail: props.voterEmail,
      voterName: props.voterName,
    }))
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Canny tags.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cannyRequest(context.auth, '/tags/list')
  },
})

function manualWebhookTrigger(name: string, displayName: string, eventType?: string) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives Canny webhook events. Configure this trigger URL in Canny; signature verification is not performed because raw request bodies are not available here.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: {
      objectType: 'post',
      type: eventType ?? 'post.created',
      object: {
        id: 'post_123',
        title: 'An awesome feature request',
        status: 'open',
      },
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const body = context.payload.body as { type?: string }
      if (eventType && body?.type !== eventType) return []
      return [body]
    },
  })
}

export const canny = createPiece({
  displayName: 'Canny',
  description: 'Manage Canny feedback boards, posts, comments, votes, tags, and webhook events',
  logoUrl: 'https://weavz.io/integrations/canny.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Secret API Key',
    description: 'Canny secret API key from company settings.',
    required: true,
  }),
  actions: [
    listBoardsAction,
    listPostsAction,
    retrievePostAction,
    createPostAction,
    updatePostAction,
    deletePostAction,
    listCommentsAction,
    createCommentAction,
    createVoteAction,
    listTagsAction,
  ],
  triggers: [
    manualWebhookTrigger('post_created', 'Post Created', 'post.created'),
    manualWebhookTrigger('post_status_changed', 'Post Status Changed', 'post.status_changed'),
    manualWebhookTrigger('webhook_event', 'Webhook Event'),
  ],
})
