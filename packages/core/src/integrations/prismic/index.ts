import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type PrismicAuth = { repository: string; accessToken: string }

async function getPrismicRef(auth: PrismicAuth): Promise<string> {
  const response = await fetch(`https://${auth.repository}.cdn.prismic.io/api/v2`, {
    headers: {
      ...(auth.accessToken && { 'Authorization': `Token ${auth.accessToken}` }),
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Prismic API error (${response.status}): ${error}`)
  }
  const data = await response.json() as { refs: Array<{ id: string; ref: string; isMasterRef: boolean }> }
  const masterRef = data.refs.find((r: { isMasterRef: boolean }) => r.isMasterRef)
  if (!masterRef) {
    throw new Error('Prismic: could not find master ref')
  }
  return masterRef.ref
}

async function prismicQuery(auth: PrismicAuth, params: Record<string, string>) {
  const ref = await getPrismicRef(auth)
  const searchParams = new URLSearchParams({ ref, ...params })
  if (auth.accessToken) {
    searchParams.set('access_token', auth.accessToken)
  }
  const response = await fetch(
    `https://${auth.repository}.cdn.prismic.io/api/v2/documents/search?${searchParams}`,
  )
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Prismic API error (${response.status}): ${error}`)
  }
  return response.json()
}

const queryDocumentsAction = createAction({
  name: 'query_documents',
  displayName: 'Query Documents',
  description: 'Query documents from your Prismic repository using predicates',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'Query',
      description: 'Prismic query predicate (e.g., [[at(document.type, "blog_post")]])',
      required: false,
    }),
    pageSize: Property.Number({
      displayName: 'Page Size',
      description: 'Number of results per page (max 100)',
      required: false,
      defaultValue: 20,
    }),
    page: Property.Number({
      displayName: 'Page',
      description: 'Page number to retrieve',
      required: false,
      defaultValue: 1,
    }),
    orderings: Property.ShortText({
      displayName: 'Orderings',
      description: 'Order results (e.g., [document.first_publication_date desc])',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as PrismicAuth
    const { query, pageSize, page, orderings } = context.propsValue as unknown as {
      query?: string; pageSize?: number; page?: number; orderings?: string
    }
    const params: Record<string, string> = {}
    if (query) params.q = query
    if (pageSize) params.pageSize = String(pageSize)
    if (page) params.page = String(page)
    if (orderings) params.orderings = orderings
    return prismicQuery(auth, params)
  },
})

const getDocumentByIdAction = createAction({
  name: 'get_document_by_id',
  displayName: 'Get Document by ID',
  description: 'Retrieve a specific document by its ID',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({
      displayName: 'Document ID',
      description: 'The ID of the document to retrieve',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as PrismicAuth
    const { documentId } = context.propsValue as unknown as { documentId: string }
    return prismicQuery(auth, {
      q: `[[at(document.id, "${documentId}")]]`,
    })
  },
})

const getDocumentByUidAction = createAction({
  name: 'get_document_by_uid',
  displayName: 'Get Document by UID',
  description: 'Retrieve a specific document by its UID and type',
  requireAuth: true,
  props: {
    type: Property.ShortText({
      displayName: 'Document Type',
      description: 'The custom type of the document (e.g., "blog_post")',
      required: true,
    }),
    uid: Property.ShortText({
      displayName: 'UID',
      description: 'The UID of the document',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as PrismicAuth
    const { type, uid } = context.propsValue as unknown as { type: string; uid: string }
    return prismicQuery(auth, {
      q: `[[at(my.${type}.uid, "${uid}")]]`,
    })
  },
})

const getDocumentsByTypeAction = createAction({
  name: 'get_documents_by_type',
  displayName: 'Get Documents by Type',
  description: 'Retrieve all documents of a specific custom type',
  requireAuth: true,
  props: {
    type: Property.ShortText({
      displayName: 'Document Type',
      description: 'The custom type to filter by (e.g., "blog_post", "page")',
      required: true,
    }),
    pageSize: Property.Number({
      displayName: 'Page Size',
      description: 'Number of results per page (max 100)',
      required: false,
      defaultValue: 20,
    }),
    page: Property.Number({
      displayName: 'Page',
      description: 'Page number to retrieve',
      required: false,
      defaultValue: 1,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as PrismicAuth
    const { type, pageSize, page } = context.propsValue as unknown as { type: string; pageSize?: number; page?: number }
    const params: Record<string, string> = {
      q: `[[at(document.type, "${type}")]]`,
    }
    if (pageSize) params.pageSize = String(pageSize)
    if (page) params.page = String(page)
    return prismicQuery(auth, params)
  },
})

export const prismic = createPiece({
  displayName: 'Prismic',
  description: 'Headless CMS for content management with a visual editor and API-first approach',
  logoUrl: 'https://cdn.activepieces.com/pieces/prismic.png',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Prismic repository credentials',
    required: true,
    props: {
      repository: Property.ShortText({
        displayName: 'Repository Name',
        description: 'Your Prismic repository name (e.g., "my-repo" from my-repo.prismic.io)',
        required: true,
      }),
      accessToken: PieceAuth.SecretText({
        displayName: 'Access Token',
        description: 'Your Prismic permanent access token (from Settings > API & Security)',
        required: true,
      }),
    },
  }),
  actions: [queryDocumentsAction, getDocumentByIdAction, getDocumentByUidAction, getDocumentsByTypeAction],
  triggers: [],
})
