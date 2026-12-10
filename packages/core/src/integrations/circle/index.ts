import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://app.circle.so/api/v1'

async function circleRequest(apiToken: string, path: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Token ${apiToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Circle API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listSpacesAction = createAction({
  name: 'list_spaces',
  displayName: 'List Spaces',
  description: 'List all spaces in your Circle community',
  requireAuth: true,
  props: {
    communityId: Property.ShortText({ displayName: 'Community ID', description: 'Your Circle community ID', required: true }),
  },
  async run(context) {
    const { communityId } = context.propsValue as unknown as { communityId: string }
    return circleRequest(context.auth as unknown as string, `/spaces?community_id=${communityId}`, 'GET')
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List members in your Circle community',
  requireAuth: true,
  props: {
    communityId: Property.ShortText({ displayName: 'Community ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { communityId, perPage, page } = context.propsValue as unknown as { communityId: string; perPage?: number; page?: number }
    const params = new URLSearchParams()
    params.set('community_id', communityId)
    params.set('per_page', String(perPage ?? 20))
    params.set('page', String(page ?? 1))
    return circleRequest(context.auth as unknown as string, `/community_members?${params}`, 'GET')
  },
})

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a new post in a Circle space',
  requireAuth: true,
  props: {
    communityId: Property.ShortText({ displayName: 'Community ID', required: true }),
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    name: Property.ShortText({ displayName: 'Title', description: 'The post title', required: true }),
    body: Property.LongText({ displayName: 'Body', description: 'The post body content (HTML supported)', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Published', value: 'published' },
          { label: 'Draft', value: 'draft' },
        ],
      },
    }),
  },
  async run(context) {
    const { communityId, spaceId, name, body, status } = context.propsValue as unknown as {
      communityId: string; spaceId: string; name: string; body: string; status?: string
    }
    return circleRequest(context.auth as unknown as string, '/posts', 'POST', {
      community_id: Number(communityId),
      space_id: Number(spaceId),
      name,
      body,
      status: status || 'published',
    })
  },
})

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List posts in a Circle space',
  requireAuth: true,
  props: {
    communityId: Property.ShortText({ displayName: 'Community ID', required: true }),
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { communityId, spaceId, perPage, page } = context.propsValue as unknown as {
      communityId: string; spaceId: string; perPage?: number; page?: number
    }
    const params = new URLSearchParams()
    params.set('community_id', communityId)
    params.set('space_id', spaceId)
    params.set('per_page', String(perPage ?? 20))
    params.set('page', String(page ?? 1))
    return circleRequest(context.auth as unknown as string, `/posts?${params}`, 'GET')
  },
})

export const circle = createPiece({
  displayName: 'Circle',
  description: 'Community platform for creators, brands, and businesses',
  logoUrl: 'https://cdn.activepieces.com/pieces/circle.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Circle API token (found in Settings > API)',
    required: true,
  }),
  actions: [listSpacesAction, listMembersAction, createPostAction, listPostsAction],
  triggers: [],
})
