import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.slite.com/v1'

async function sliteRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Slite API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listNotesAction = createAction({
  name: 'list_notes',
  displayName: 'List Notes',
  description: 'List notes in your Slite workspace',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    return sliteRequest(context.auth as unknown as string, `/notes?${params}`)
  },
})

const getNoteAction = createAction({
  name: 'get_note',
  displayName: 'Get Note',
  description: 'Get the content of a specific Slite note',
  requireAuth: true,
  props: {
    noteId: Property.ShortText({ displayName: 'Note ID', required: true }),
  },
  async run(context) {
    const { noteId } = context.propsValue as unknown as { noteId: string }
    return sliteRequest(context.auth as unknown as string, `/notes/${noteId}`)
  },
})

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Create a new note in Slite',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    markdown: Property.LongText({ displayName: 'Content (Markdown)', description: 'Note content in Markdown format', required: true }),
    parentNoteId: Property.ShortText({ displayName: 'Parent Note ID', description: 'ID of the parent note or channel', required: false }),
  },
  async run(context) {
    const { title, markdown, parentNoteId } = context.propsValue as unknown as {
      title: string; markdown: string; parentNoteId?: string
    }
    return sliteRequest(context.auth as unknown as string, '/notes', 'POST', {
      title,
      markdown,
      ...(parentNoteId && { parentNoteId }),
    })
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search Notes',
  description: 'Search for notes in Slite',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { query, limit } = context.propsValue as unknown as { query: string; limit?: number }
    const params = new URLSearchParams({
      query,
      limit: String(limit ?? 10),
    })
    return sliteRequest(context.auth as unknown as string, `/search-notes?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Slite API',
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
    return sliteRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const slite = createPiece({
  displayName: 'Slite',
  description: 'AI-powered knowledge base for teams to organize and share documentation',
  logoUrl: 'https://weavz.io/integrations/slite.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Slite API key',
    required: true,
  }),
  actions: [listNotesAction, getNoteAction, createNoteAction, searchAction, customApiCallAction],
  triggers: [],
})
