import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.later.com/v1'

async function laterRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Later API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Schedule a new post in Later',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', description: 'The social profile ID to post to', required: true }),
    caption: Property.LongText({ displayName: 'Caption', description: 'The post caption/text', required: true }),
    scheduledAt: Property.ShortText({ displayName: 'Scheduled At', description: 'ISO 8601 date to schedule the post', required: false }),
    mediaUrl: Property.ShortText({ displayName: 'Media URL', description: 'URL of the media to attach', required: false }),
  },
  async run(context) {
    const { profileId, caption, scheduledAt, mediaUrl } = context.propsValue as unknown as {
      profileId: string; caption: string; scheduledAt?: string; mediaUrl?: string
    }
    return laterRequest(context.auth as unknown as string, '/posts', 'POST', {
      profile_id: profileId,
      caption,
      ...(scheduledAt && { scheduled_at: scheduledAt }),
      ...(mediaUrl && { media_url: mediaUrl }),
    })
  },
})

const listPostsAction = createAction({
  name: 'list_posts',
  displayName: 'List Posts',
  description: 'List scheduled and published posts from Later',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Scheduled', value: 'scheduled' },
          { label: 'Published', value: 'published' },
          { label: 'Draft', value: 'draft' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { profileId, status, limit } = context.propsValue as unknown as {
      profileId?: string; status?: string; limit?: number
    }
    const params = new URLSearchParams()
    if (profileId) params.set('profile_id', profileId)
    if (status) params.set('status', status)
    params.set('limit', String(limit ?? 25))
    return laterRequest(context.auth as unknown as string, `/posts?${params}`)
  },
})

const listProfilesAction = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List social profiles connected to your Later account',
  requireAuth: true,
  props: {},
  async run(context) {
    return laterRequest(context.auth as unknown as string, '/profiles')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Later API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return laterRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const later = createPiece({
  displayName: 'Later',
  description: 'Social media scheduling and marketing platform for visual content',
  logoUrl: 'https://weavz.io/integrations/later.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Later API key',
    required: true,
  }),
  actions: [createPostAction, listPostsAction, listProfilesAction, customApiCallAction],
  triggers: [],
})
