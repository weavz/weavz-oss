import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://directory.peppol.eu/search/1.0'

function appendQuery(values: Record<string, QueryValue | QueryValue[]>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    const items = Array.isArray(value) ? value : [value]
    for (const item of items) {
      if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
    }
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function peppolDirectoryRequest(query: Record<string, QueryValue | QueryValue[]>) {
  const response = await fetch(`${BASE_URL}/json${appendQuery(query)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Peppol Directory API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchParticipantsAction = createAction({
  name: 'search_participants',
  displayName: 'Search Participants',
  description: 'Search the public Peppol Directory by participant, name, country, identifiers, document type, or generic query.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Generic Query', description: 'Optional q parameter. Use for broad search.', required: false }),
    participant: Property.ShortText({ displayName: 'Participant ID', description: 'Exact participant ID including scheme, for example iso6523-actorid-upis::9915:example.', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code.', required: false }),
    identifierScheme: Property.ShortText({ displayName: 'Identifier Scheme', required: false }),
    identifierValue: Property.ShortText({ displayName: 'Identifier Value', required: false }),
    documentType: Property.ShortText({ displayName: 'Document Type', description: 'Peppol document type identifier.', required: false }),
    pageIndex: Property.Number({ displayName: 'Result Page Index', required: false }),
    pageCount: Property.Number({ displayName: 'Result Page Count', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return peppolDirectoryRequest({
      q: props.query,
      participant: props.participant,
      name: props.name,
      country: props.country,
      identifierScheme: props.identifierScheme,
      identifierValue: props.identifierValue,
      doctype: props.documentType,
      rpi: props.pageIndex,
      rpc: props.pageCount,
    })
  },
})

const getParticipantAction = createAction({
  name: 'get_participant',
  displayName: 'Get Participant',
  description: 'Search the Peppol Directory for an exact participant identifier.',
  requireAuth: false,
  props: {
    participant: Property.ShortText({ displayName: 'Participant ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { participant: string }
    return peppolDirectoryRequest({ participant: props.participant })
  },
})

const checkDocumentSupportAction = createAction({
  name: 'check_document_support',
  displayName: 'Check Document Support',
  description: 'Check whether a participant advertises support for a Peppol document type.',
  requireAuth: false,
  props: {
    participant: Property.ShortText({ displayName: 'Participant ID', required: true }),
    documentType: Property.ShortText({ displayName: 'Document Type', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { participant: string; documentType: string }
    return peppolDirectoryRequest({ participant: props.participant, doctype: props.documentType })
  },
})

export const peppolDirectory = createPiece({
  displayName: 'Peppol Directory',
  description: 'Public Peppol participant and document capability search.',
  logoUrl: 'https://weavz.io/integrations/peppol-directory.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.ACCOUNTING],
  auth: PieceAuth.None(),
  actions: [searchParticipantsAction, getParticipantAction, checkDocumentSupportAction],
  triggers: [],
})
