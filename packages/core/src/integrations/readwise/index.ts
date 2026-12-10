import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const READWISE_API = 'https://readwise.io/api/v2'
const READER_API = 'https://readwise.io/api/v3'

async function readwiseRequest(token: string, baseUrl: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Token ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Readwise API error (${response.status}): ${text}`)
  return data
}

function params(values: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

const listHighlights = createAction({
  name: 'list_highlights',
  displayName: 'List Highlights',
  description: 'List Readwise highlights with optional book, page, and update filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    bookId: Property.Number({ displayName: 'Book ID', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; pageSize?: number; bookId?: number; updatedAfter?: string }
    return readwiseRequest(context.auth as unknown as string, READWISE_API, `/highlights/${params({
      page: props.page,
      page_size: props.pageSize,
      book_id: props.bookId,
      updated_after: props.updatedAfter,
    })}`)
  },
})

const exportHighlights = createAction({
  name: 'export_highlights',
  displayName: 'Export Highlights',
  description: 'Export all Readwise books and highlights, optionally changed after a timestamp.',
  requireAuth: true,
  props: {
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO timestamp.', required: false }),
  },
  async run(context) {
    const { updatedAfter } = context.propsValue as unknown as { updatedAfter?: string }
    return readwiseRequest(context.auth as unknown as string, READWISE_API, `/export/${params({ updated_after: updatedAfter })}`)
  },
})

const createHighlights = createAction({
  name: 'create_highlights',
  displayName: 'Create Highlights',
  description: 'Create one or more Readwise highlights.',
  requireAuth: true,
  props: {
    highlights: Property.Array({
      displayName: 'Highlights',
      description: 'Array of highlight objects accepted by the Readwise v2 highlights endpoint.',
      required: true,
    }),
  },
  async run(context) {
    const { highlights } = context.propsValue as unknown as { highlights: unknown[] }
    return readwiseRequest(context.auth as unknown as string, READWISE_API, '/highlights/', 'POST', { highlights })
  },
})

const updateHighlight = createAction({
  name: 'update_highlight',
  displayName: 'Update Highlight',
  description: 'Update highlight text, note, tags, or location fields.',
  requireAuth: true,
  props: {
    highlightId: Property.Number({ displayName: 'Highlight ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'PATCH body for the highlight.', required: true }),
  },
  async run(context) {
    const { highlightId, fields } = context.propsValue as unknown as { highlightId: number; fields: Record<string, unknown> }
    return readwiseRequest(context.auth as unknown as string, READWISE_API, `/highlights/${highlightId}/`, 'PATCH', fields)
  },
})

const deleteHighlight = createAction({
  name: 'delete_highlight',
  displayName: 'Delete Highlight',
  description: 'Delete a Readwise highlight.',
  requireAuth: true,
  props: {
    highlightId: Property.Number({ displayName: 'Highlight ID', required: true }),
  },
  async run(context) {
    const { highlightId } = context.propsValue as unknown as { highlightId: number }
    return readwiseRequest(context.auth as unknown as string, READWISE_API, `/highlights/${highlightId}/`, 'DELETE')
  },
})

const listReaderDocuments = createAction({
  name: 'list_reader_documents',
  displayName: 'List Reader Documents',
  description: 'List Readwise Reader documents with location and updated-after filters.',
  requireAuth: true,
  props: {
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO timestamp.', required: false }),
    location: Property.StaticDropdown({
      displayName: 'Location',
      required: false,
      options: { options: [
        { label: 'New', value: 'new' },
        { label: 'Later', value: 'later' },
        { label: 'Shortlist', value: 'shortlist' },
        { label: 'Archive', value: 'archive' },
        { label: 'Feed', value: 'feed' },
      ] },
    }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { updatedAfter?: string; location?: string; pageCursor?: string }
    return readwiseRequest(context.auth as unknown as string, READER_API, `/list/${params({
      updatedAfter: props.updatedAfter,
      location: props.location,
      pageCursor: props.pageCursor,
    })}`)
  },
})

const createReaderDocument = createAction({
  name: 'create_reader_document',
  displayName: 'Save Reader Document',
  description: 'Save a URL into Readwise Reader.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    html: Property.LongText({ displayName: 'HTML', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    savedUsing: Property.ShortText({ displayName: 'Saved Using', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; html?: string; tags?: string[]; savedUsing?: string }
    return readwiseRequest(context.auth as unknown as string, READER_API, '/save/', 'POST', {
      url: props.url,
      html: props.html,
      tags: props.tags,
      saved_using: props.savedUsing,
    })
  },
})

const updateReaderDocument = createAction({
  name: 'update_reader_document',
  displayName: 'Update Reader Document',
  description: 'Update a Readwise Reader document.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'PATCH body for the document.', required: true }),
  },
  async run(context) {
    const { documentId, fields } = context.propsValue as unknown as { documentId: string; fields: Record<string, unknown> }
    return readwiseRequest(context.auth as unknown as string, READER_API, `/update/${documentId}/`, 'PATCH', fields)
  },
})

const deleteReaderDocument = createAction({
  name: 'delete_reader_document',
  displayName: 'Delete Reader Document',
  description: 'Delete a Readwise Reader document.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { documentId } = context.propsValue as unknown as { documentId: string }
    return readwiseRequest(context.auth as unknown as string, READER_API, `/delete/${documentId}/`, 'DELETE')
  },
})

const newReaderDocument = createTrigger({
  name: 'new_reader_document',
  displayName: 'New Reader Document',
  description: 'Triggers when Readwise Reader returns documents updated since the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: '01h...', title: 'Saved article', url: 'https://example.com' },
  async onEnable(context) {
    await context.store.put('lastUpdatedAfter', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastUpdatedAfter = ((await context.store.get('lastUpdatedAfter')) as string) || new Date(0).toISOString()
    const result = await readwiseRequest(context.auth as unknown as string, READER_API, `/list/${params({ updatedAfter: lastUpdatedAfter })}`)
    await context.store.put('lastUpdatedAfter', new Date().toISOString())
    return Array.isArray(result?.results) ? result.results : []
  },
})

export const readwise = createPiece({
  displayName: 'Readwise',
  description: 'Capture, export, update, and monitor Readwise highlights and Reader documents.',
  logoUrl: 'https://weavz.io/integrations/readwise.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Readwise API token.',
    required: true,
  }),
  actions: [
    listHighlights,
    exportHighlights,
    createHighlights,
    updateHighlight,
    deleteHighlight,
    listReaderDocuments,
    createReaderDocument,
    updateReaderDocument,
    deleteReaderDocument,
  ],
  triggers: [newReaderDocument],
})
