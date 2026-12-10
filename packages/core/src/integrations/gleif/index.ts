import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.gleif.org/api/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const qs = query.toString()
  return `${path}${qs ? `?${qs}` : ''}`
}

async function gleifRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: { Accept: 'application/vnd.api+json, application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`GLEIF API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchLeiRecordsAction = createAction({
  name: 'search_lei_records',
  displayName: 'Search LEI Records',
  description: 'Search GLEIF LEI records by legal name, LEI, country, jurisdiction, or registration status.',
  requireAuth: false,
  props: {
    legalName: Property.ShortText({ displayName: 'Legal Name', required: false }),
    lei: Property.ShortText({ displayName: 'LEI', required: false }),
    country: Property.ShortText({ displayName: 'Country Code', description: 'ISO country code for the legal address.', required: false }),
    jurisdiction: Property.ShortText({ displayName: 'Jurisdiction', description: 'Registration jurisdiction code.', required: false }),
    registrationStatus: Property.ShortText({ displayName: 'Registration Status', description: 'For example ISSUED, LAPSED, or RETIRED.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gleifRequest('/lei-records', clean({
      'filter[entity.legalName]': props.legalName,
      'filter[lei]': props.lei,
      'filter[entity.legalAddress.country]': props.country,
      'filter[entity.registeredAt.id]': props.jurisdiction,
      'filter[registration.status]': props.registrationStatus,
      'page[size]': props.pageSize ?? 25,
      'page[number]': props.pageNumber ?? 1,
    }))
  },
})

const getLeiRecordAction = createAction({
  name: 'get_lei_record',
  displayName: 'Get LEI Record',
  description: 'Get one GLEIF LEI record by LEI.',
  requireAuth: false,
  props: {
    lei: Property.ShortText({ displayName: 'LEI', required: true }),
  },
  async run(context) {
    return gleifRequest(`/lei-records/${encodeURIComponent(String((context.propsValue as JsonObject).lei))}`)
  },
})

const getLeiRelationshipAction = createAction({
  name: 'get_lei_relationship',
  displayName: 'Get LEI Relationship',
  description: 'Get parent or child relationship records for a GLEIF LEI.',
  requireAuth: false,
  props: {
    lei: Property.ShortText({ displayName: 'LEI', required: true }),
    relationship: Property.StaticDropdown({
      displayName: 'Relationship',
      required: true,
      defaultValue: 'direct-parent',
      options: {
        options: [
          { label: 'Direct parent', value: 'direct-parent' },
          { label: 'Ultimate parent', value: 'ultimate-parent' },
          { label: 'Direct children', value: 'direct-children' },
          { label: 'Ultimate children', value: 'ultimate-children' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gleifRequest(`/lei-records/${encodeURIComponent(String(props.lei))}/${String(props.relationship)}`)
  },
})

const fuzzyLegalNameCompletionsAction = createAction({
  name: 'fuzzy_legal_name_completions',
  displayName: 'Fuzzy Legal Name Completions',
  description: 'Find GLEIF fuzzy legal-name completions for entity discovery.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gleifRequest('/fuzzycompletions', clean({
      field: 'entity.legalName',
      q: props.query,
      'page[size]': props.pageSize ?? 10,
    }))
  },
})

const listLeiIssuersAction = createAction({
  name: 'list_lei_issuers',
  displayName: 'List LEI Issuers',
  description: 'List GLEIF LEI issuers for reference data lookups.',
  requireAuth: false,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gleifRequest('/lei-issuers', clean({
      'page[size]': props.pageSize ?? 25,
      'page[number]': props.pageNumber ?? 1,
    }))
  },
})

export const gleif = createPiece({
  displayName: 'GLEIF',
  description: 'Search GLEIF Legal Entity Identifier records, reference data, and corporate relationship data.',
  logoUrl: 'https://weavz.io/integrations/gleif.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchLeiRecordsAction, getLeiRecordAction, getLeiRelationshipAction, fuzzyLegalNameCompletionsAction, listLeiIssuersAction],
  triggers: [],
})
