import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://www.courtlistener.com/api/rest/v4'

type JsonObject = Record<string, unknown>

function addText(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim()) params.set(key, value.trim())
}

function addNumber(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'number' && Number.isFinite(value)) params.set(key, String(Math.floor(value)))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

async function courtListenerRequest(auth: unknown, path: string) {
  const token = secretTextValue(auth, 'CourtListener API token')
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: {
      Authorization: `Token ${token}`,
      Accept: 'application/json',
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`CourtListener API error (${response.status}): ${text}`)
  return data
}

const paginationProps = {
  page: Property.Number({ displayName: 'Page', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false }),
}

const searchLegalRecordsAction = createAction({
  name: 'search_legal_records',
  displayName: 'Search Legal Records',
  description: 'Search CourtListener legal records with explicit filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'CourtListener search query, including field operators when needed.', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Search Type',
      required: false,
      options: {
        options: [
          { label: 'Opinions', value: 'o' },
          { label: 'RECAP Documents', value: 'r' },
          { label: 'Dockets', value: 'd' },
          { label: 'Oral Arguments', value: 'oa' },
          { label: 'People', value: 'p' },
        ],
      },
    }),
    court: Property.ShortText({ displayName: 'Court ID', description: 'Optional court slug such as scotus or ca9.', required: false }),
    filedAfter: Property.ShortText({ displayName: 'Filed After', description: 'YYYY-MM-DD.', required: false }),
    filedBefore: Property.ShortText({ displayName: 'Filed Before', description: 'YYYY-MM-DD.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addText(params, 'q', props.query)
    addText(params, 'type', props.type)
    addText(params, 'court', props.court)
    addText(params, 'filed_after', props.filedAfter)
    addText(params, 'filed_before', props.filedBefore)
    addNumber(params, 'page', props.page)
    addNumber(params, 'page_size', props.pageSize)
    return courtListenerRequest(context.auth, `/search/${queryString(params)}`)
  },
})

const getDocketAction = createAction({
  name: 'get_docket',
  displayName: 'Get Docket',
  description: 'Get one CourtListener docket by ID.',
  requireAuth: true,
  props: {
    docketId: Property.Number({ displayName: 'Docket ID', required: true }),
  },
  async run(context) {
    const { docketId } = context.propsValue as unknown as { docketId: number }
    return courtListenerRequest(context.auth, `/dockets/${docketId}/`)
  },
})

const listDocketEntriesAction = createAction({
  name: 'list_docket_entries',
  displayName: 'List Docket Entries',
  description: 'List docket entries, optionally filtered by docket ID.',
  requireAuth: true,
  props: {
    docketId: Property.Number({ displayName: 'Docket ID', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addNumber(params, 'docket', props.docketId)
    addNumber(params, 'page', props.page)
    addNumber(params, 'page_size', props.pageSize)
    return courtListenerRequest(context.auth, `/docket-entries/${queryString(params)}`)
  },
})

const getOpinionAction = createAction({
  name: 'get_opinion',
  displayName: 'Get Opinion',
  description: 'Get one CourtListener opinion by ID.',
  requireAuth: true,
  props: {
    opinionId: Property.Number({ displayName: 'Opinion ID', required: true }),
  },
  async run(context) {
    const { opinionId } = context.propsValue as unknown as { opinionId: number }
    return courtListenerRequest(context.auth, `/opinions/${opinionId}/`)
  },
})

const getClusterAction = createAction({
  name: 'get_cluster',
  displayName: 'Get Opinion Cluster',
  description: 'Get one CourtListener opinion cluster by ID.',
  requireAuth: true,
  props: {
    clusterId: Property.Number({ displayName: 'Cluster ID', required: true }),
  },
  async run(context) {
    const { clusterId } = context.propsValue as unknown as { clusterId: number }
    return courtListenerRequest(context.auth, `/clusters/${clusterId}/`)
  },
})

const listCourtsAction = createAction({
  name: 'list_courts',
  displayName: 'List Courts',
  description: 'List CourtListener courts for court ID lookup.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addNumber(params, 'page', props.page)
    addNumber(params, 'page_size', props.pageSize)
    return courtListenerRequest(context.auth, `/courts/${queryString(params)}`)
  },
})

export const courtlistener = createPiece({
  displayName: 'CourtListener',
  description: 'Legal research automation for CourtListener case law, dockets, opinions, courts, and RECAP records.',
  logoUrl: 'https://weavz.io/integrations/courtlistener.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'CourtListener API token. Authentication is recommended by CourtListener for deployed clients.',
    required: true,
  }),
  actions: [
    searchLegalRecordsAction,
    getDocketAction,
    listDocketEntriesAction,
    getOpinionAction,
    getClusterAction,
    listCourtsAction,
  ],
  triggers: [],
})
