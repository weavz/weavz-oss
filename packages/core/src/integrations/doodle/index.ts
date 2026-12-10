import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://doodle.com/api/v2.0'

async function doodleRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Doodle API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createPollAction = createAction({
  name: 'create_poll',
  displayName: 'Create Poll',
  description: 'Create a new scheduling poll in Doodle',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    options: Property.Json({
      displayName: 'Options',
      description: 'Array of date/time options: [{start: "2025-01-15T09:00:00Z", end: "2025-01-15T10:00:00Z"}, ...]',
      required: true,
    }),
    location: Property.ShortText({ displayName: 'Location', required: false }),
    deadline: Property.ShortText({ displayName: 'Deadline', description: 'Deadline for responses in ISO 8601 format', required: false }),
    hidden: Property.Checkbox({ displayName: 'Hidden', description: 'Hide participant responses from each other', required: false }),
  },
  async run(context) {
    const { title, description, options, location, deadline, hidden } = context.propsValue as unknown as {
      title: string; description?: string; options: unknown; location?: string; deadline?: string; hidden?: boolean
    }
    return doodleRequest(context.auth as unknown as string, '/polls', 'POST', {
      title,
      ...(description && { description }),
      options,
      ...(location && { location }),
      ...(deadline && { deadline }),
      ...(hidden !== undefined && { hidden }),
    })
  },
})

const listPollsAction = createAction({
  name: 'list_polls',
  displayName: 'List Polls',
  description: 'List your Doodle polls',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams({ limit: String(limit ?? 25) })
    return doodleRequest(context.auth as unknown as string, `/polls?${params}`)
  },
})

const getPollAction = createAction({
  name: 'get_poll',
  displayName: 'Get Poll',
  description: 'Get details and responses of a specific Doodle poll',
  requireAuth: true,
  props: {
    pollId: Property.ShortText({ displayName: 'Poll ID', required: true }),
  },
  async run(context) {
    const { pollId } = context.propsValue as unknown as { pollId: string }
    return doodleRequest(context.auth as unknown as string, `/polls/${pollId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Doodle API',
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
    return doodleRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const doodle = createPiece({
  displayName: 'Doodle',
  description: 'Online scheduling and polling platform for finding the best meeting times',
  logoUrl: 'https://weavz.io/integrations/doodle.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Doodle API key',
    required: true,
  }),
  actions: [createPollAction, listPollsAction, getPollAction, customApiCallAction],
  triggers: [],
})
