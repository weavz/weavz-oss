import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type SanityAuth = { projectId: string; dataset: string; token: string }

const DEFAULT_API_VERSION = 'v2025-02-19'

function sanityBaseUrl(projectId: string, useCdn = false) {
  const host = useCdn ? 'apicdn.sanity.io' : 'api.sanity.io'
  return `https://${projectId}.${host}/${DEFAULT_API_VERSION}`
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value == null || value === '') return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object`)
  try {
    const parsed = JSON.parse(value) as unknown
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} must be a JSON object`)
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof Error && error.message.includes('must be a JSON object')) throw error
    throw new Error(`Invalid JSON in ${label}`)
  }
}

function parseStringArray(value: unknown, label: string): string[] {
  if (value == null || value === '') return []
  if (Array.isArray(value)) return value.map(item => String(item)).filter(Boolean)
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON array or comma-separated list`)
  const trimmed = value.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array`)
      return parsed.map(item => String(item)).filter(Boolean)
    } catch (error) {
      if (error instanceof Error && error.message.includes('must be a JSON array')) throw error
      throw new Error(`Invalid JSON in ${label}`)
    }
  }
  return trimmed.split(',').map(item => item.trim()).filter(Boolean)
}

async function sanityRequest(
  auth: SanityAuth,
  path: string,
  method = 'GET',
  body?: unknown,
  options?: { useCdn?: boolean },
) {
  const response = await fetch(`${sanityBaseUrl(auth.projectId, options?.useCdn)}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Sanity API error (${response.status}): ${error}`)
  }
  return response.json()
}

function mutationOptions(returnDocuments?: boolean, visibility?: string) {
  const params = new URLSearchParams()
  params.set('returnIds', 'true')
  params.set('returnDocuments', String(returnDocuments ?? true))
  if (visibility) params.set('visibility', visibility)
  const query = params.toString()
  return query ? `?${query}` : ''
}

const queryAction = createAction({
  name: 'query',
  displayName: 'Query Documents (GROQ)',
  description: 'Run a GROQ query against a Sanity dataset with optional parameters.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GROQ Query', description: 'For example: *[_type == "post"] | order(_updatedAt desc)[0...10]', required: true }),
    params: Property.Json({ displayName: 'Parameters', description: 'Optional GROQ parameters as a JSON object. Keys are passed as $key.', required: false }),
    useCdn: Property.Checkbox({ displayName: 'Use CDN', description: 'Use the cached API CDN for read-only public queries.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { query, params, useCdn } = context.propsValue as unknown as { query: string; params?: unknown; useCdn?: boolean }
    const auth = customAuthProps<SanityAuth>(context.auth, 'Sanity authentication')
    const searchParams = new URLSearchParams({ query })
    for (const [key, value] of Object.entries(parseJsonObject(params, 'parameters'))) {
      searchParams.set(`$${key}`, JSON.stringify(value))
    }
    return sanityRequest(auth, `/data/query/${auth.dataset}?${searchParams}`, 'GET', undefined, { useCdn })
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Fetch a Sanity document by ID.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    includeDrafts: Property.Checkbox({ displayName: 'Include Drafts', description: 'Also check drafts.<id> when the published document is not returned.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { documentId, includeDrafts } = context.propsValue as unknown as { documentId: string; includeDrafts?: boolean }
    const auth = customAuthProps<SanityAuth>(context.auth, 'Sanity authentication')
    const ids = includeDrafts && !documentId.startsWith('drafts.') ? [documentId, `drafts.${documentId}`] : [documentId]
    const searchParams = new URLSearchParams({
      query: '*[_id in $ids][0]',
      '$ids': JSON.stringify(ids),
    })
    return sanityRequest(auth, `/data/query/${auth.dataset}?${searchParams}`)
  },
})

const listDocumentsByTypeAction = createAction({
  name: 'list_documents_by_type',
  displayName: 'List Documents by Type',
  description: 'List recent documents of a Sanity document type.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Document Type', description: 'The _type value, for example post or author.', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100 documents.', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    orderBy: Property.ShortText({ displayName: 'Order By', description: 'GROQ order expression, for example _updatedAt desc.', required: false }),
    useCdn: Property.Checkbox({ displayName: 'Use CDN', required: false, defaultValue: false }),
  },
  async run(context) {
    const { type, limit, offset, orderBy, useCdn } = context.propsValue as unknown as {
      type: string
      limit?: number
      offset?: number
      orderBy?: string
      useCdn?: boolean
    }
    const safeLimit = Math.min(Math.max(Number(limit ?? 20), 1), 100)
    const start = Math.max(Number(offset ?? 0), 0)
    const order = orderBy?.trim() || '_updatedAt desc'
    const searchParams = new URLSearchParams({
      query: `*[_type == $type] | order(${order})[$start...$end]`,
      '$type': JSON.stringify(type),
      '$start': JSON.stringify(start),
      '$end': JSON.stringify(start + safeLimit),
    })
    return sanityRequest(authFrom(context), `/data/query/${authFrom(context).dataset}?${searchParams}`, 'GET', undefined, { useCdn })
  },
})

function authFrom(context: { auth: unknown }): SanityAuth {
  return customAuthProps<SanityAuth>(context.auth, 'Sanity authentication')
}

const createDocumentAction = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a Sanity document. The document is not published separately; Sanity document visibility depends on the ID and dataset rules.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Document Type', description: 'The _type of the document to create.', required: true }),
    documentId: Property.ShortText({ displayName: 'Document ID', description: 'Optional custom _id. Use drafts.<id> to create a draft document.', required: false }),
    document: Property.Json({ displayName: 'Document Fields', description: 'Document field values as a JSON object. _type is set from Document Type.', required: true }),
    visibility: Property.StaticDropdown({
      displayName: 'Mutation Visibility',
      required: false,
      defaultValue: 'sync',
      options: {
        options: [
          { label: 'Sync', value: 'sync' },
          { label: 'Async', value: 'async' },
          { label: 'Deferred', value: 'deferred' },
        ],
      },
    }),
  },
  async run(context) {
    const { type, documentId, document, visibility } = context.propsValue as unknown as {
      type: string
      documentId?: string
      document: unknown
      visibility?: string
    }
    const doc: Record<string, unknown> = { ...parseJsonObject(document, 'document fields'), _type: type }
    if (documentId) doc._id = documentId
    return sanityRequest(authFrom(context), `/data/mutate/${authFrom(context).dataset}${mutationOptions(true, visibility)}`, 'POST', {
      mutations: [{ create: doc }],
    })
  },
})

const updateDocumentAction = createAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Patch fields on an existing Sanity document.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    set: Property.Json({ displayName: 'Set Fields', description: 'JSON object of fields to set.', required: false }),
    unset: Property.LongText({ displayName: 'Unset Fields', description: 'JSON array or comma-separated field paths to unset.', required: false }),
    visibility: Property.StaticDropdown({
      displayName: 'Mutation Visibility',
      required: false,
      defaultValue: 'sync',
      options: {
        options: [
          { label: 'Sync', value: 'sync' },
          { label: 'Async', value: 'async' },
          { label: 'Deferred', value: 'deferred' },
        ],
      },
    }),
  },
  async run(context) {
    const { documentId, set, unset, visibility } = context.propsValue as unknown as {
      documentId: string
      set?: unknown
      unset?: unknown
      visibility?: string
    }
    const patch: Record<string, unknown> = { id: documentId }
    const setFields = parseJsonObject(set, 'set fields')
    const unsetFields = parseStringArray(unset, 'unset fields')
    if (Object.keys(setFields).length > 0) patch.set = setFields
    if (unsetFields.length > 0) patch.unset = unsetFields
    if (!patch.set && !patch.unset) throw new Error('Provide at least one field to set or unset')
    return sanityRequest(authFrom(context), `/data/mutate/${authFrom(context).dataset}${mutationOptions(true, visibility)}`, 'POST', {
      mutations: [{ patch }],
    })
  },
})

const deleteDocumentAction = createAction({
  name: 'delete_document',
  displayName: 'Delete Document',
  description: 'Delete a Sanity document. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Must be checked to delete the document.', required: true, defaultValue: false }),
  },
  async run(context) {
    const { documentId, confirmDelete } = context.propsValue as unknown as { documentId: string; confirmDelete?: boolean }
    if (!confirmDelete) throw new Error('Confirm Delete must be checked before deleting a document')
    return sanityRequest(authFrom(context), `/data/mutate/${authFrom(context).dataset}${mutationOptions(false)}`, 'POST', {
      mutations: [{ delete: { id: documentId } }],
    })
  },
})

export const sanity = createPiece({
  displayName: 'Sanity',
  description: 'Headless CMS and structured content platform',
  logoUrl: 'https://weavz.io/integrations/sanity.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Sanity project ID, dataset, and API token.',
    required: true,
    props: {
      projectId: Property.ShortText({ displayName: 'Project ID', description: 'Your Sanity project ID.', required: true }),
      dataset: Property.ShortText({ displayName: 'Dataset', description: 'Dataset name, for example production.', required: true }),
      token: PieceAuth.SecretText({ displayName: 'API Token', description: 'Sanity API token with the permissions required for selected actions.', required: true }),
    },
  }),
  actions: [queryAction, getDocumentAction, listDocumentsByTypeAction, createDocumentAction, updateDocumentAction, deleteDocumentAction],
  triggers: [],
})
