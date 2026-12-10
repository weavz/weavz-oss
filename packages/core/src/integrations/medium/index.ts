import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.medium.com/v1'

async function mediumRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Medium API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function getUserId(token: string): Promise<string> {
  const res = (await mediumRequest(token, '/me')) as { data: { id: string } }
  return res.data.id
}

// --- Actions ---

const createPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a new post on Medium',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'Post body in HTML or Markdown', required: true }),
    contentFormat: Property.StaticDropdown({
      displayName: 'Content Format',
      required: true,
      defaultValue: 'markdown',
      options: {
        options: [
          { label: 'Markdown', value: 'markdown' },
          { label: 'HTML', value: 'html' },
        ],
      },
    }),
    publishStatus: Property.StaticDropdown({
      displayName: 'Publish Status',
      required: true,
      defaultValue: 'draft',
      options: {
        options: [
          { label: 'Draft', value: 'draft' },
          { label: 'Public', value: 'public' },
          { label: 'Unlisted', value: 'unlisted' },
        ],
      },
    }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags (max 5)', required: false }),
  },
  async run(context) {
    const { title, content, contentFormat, publishStatus, tags } = context.propsValue as unknown as {
      title: string; content: string; contentFormat: string; publishStatus: string; tags?: string
    }
    const token = context.auth as unknown as string
    const userId = await getUserId(token)
    const tagList = tags ? tags.split(',').map((t: string) => t.trim()).filter(Boolean).slice(0, 5) : undefined
    return mediumRequest(token, `/users/${userId}/posts`, 'POST', {
      title,
      content,
      contentFormat,
      publishStatus,
      ...(tagList && tagList.length > 0 && { tags: tagList }),
    })
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get the authenticated user profile',
  requireAuth: true,
  props: {},
  async run(context) {
    return mediumRequest(context.auth as unknown as string, '/me')
  },
})

const listPublicationsAction = createAction({
  name: 'list_publications',
  displayName: 'List Publications',
  description: 'List publications for the authenticated user',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = context.auth as unknown as string
    const userId = await getUserId(token)
    return mediumRequest(token, `/users/${userId}/publications`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Medium API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /me)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return mediumRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const medium = createPiece({
  displayName: 'Medium',
  description: 'Online publishing platform for writers and readers',
  logoUrl: 'https://weavz.io/integrations/medium.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'Integration Token',
    description: 'Your Medium integration token',
    required: true,
  }),
  actions: [createPostAction, getUserAction, listPublicationsAction, customApiCallAction],
  triggers: [],
})
