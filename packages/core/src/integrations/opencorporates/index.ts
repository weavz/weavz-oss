import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.opencorporates.com/v0.4'

const auth = PieceAuth.SecretText({
  displayName: 'API Token',
  description: 'OpenCorporates API token. Sent with the X-API-TOKEN header.',
  required: true,
})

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

async function openCorporatesRequest(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      'X-API-TOKEN': secretTextValue(authValue, 'OpenCorporates API token'),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`OpenCorporates API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchCompaniesAction = createAction({
  name: 'search_companies',
  displayName: 'Search Companies',
  description: 'Search OpenCorporates company records across jurisdictions.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    jurisdictionCode: Property.ShortText({ displayName: 'Jurisdiction Code', description: 'Optional code such as gb, us_de, or fr.', required: false }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      options: { options: [{ label: 'Score', value: 'score' }, { label: 'Company name', value: 'company_name' }, { label: 'Incorporation date', value: 'incorporation_date' }] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openCorporatesRequest(context.auth, '/companies/search', clean({
      q: props.query,
      jurisdiction_code: props.jurisdictionCode,
      order: props.order,
      page: props.page ?? 1,
      per_page: props.perPage ?? 30,
    }))
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Get one OpenCorporates company by jurisdiction code and company number.',
  requireAuth: true,
  props: {
    jurisdictionCode: Property.ShortText({ displayName: 'Jurisdiction Code', required: true }),
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openCorporatesRequest(context.auth, `/companies/${encodeURIComponent(String(props.jurisdictionCode))}/${encodeURIComponent(String(props.companyNumber))}`)
  },
})

const listCompanyFilingsAction = createAction({
  name: 'list_company_filings',
  displayName: 'List Company Filings',
  description: 'List OpenCorporates filings for a company where available from source registers.',
  requireAuth: true,
  props: {
    jurisdictionCode: Property.ShortText({ displayName: 'Jurisdiction Code', required: true }),
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openCorporatesRequest(context.auth, `/companies/${encodeURIComponent(String(props.jurisdictionCode))}/${encodeURIComponent(String(props.companyNumber))}/filings`, clean({
      page: props.page ?? 1,
      per_page: props.perPage ?? 30,
    }))
  },
})

const listCompanyOfficersAction = createAction({
  name: 'list_company_officers',
  displayName: 'List Company Officers',
  description: 'List OpenCorporates officers for a company where available from source registers.',
  requireAuth: true,
  props: {
    jurisdictionCode: Property.ShortText({ displayName: 'Jurisdiction Code', required: true }),
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openCorporatesRequest(context.auth, `/companies/${encodeURIComponent(String(props.jurisdictionCode))}/${encodeURIComponent(String(props.companyNumber))}/officers`, clean({
      page: props.page ?? 1,
      per_page: props.perPage ?? 30,
    }))
  },
})

const searchOfficersAction = createAction({
  name: 'search_officers',
  displayName: 'Search Officers',
  description: 'Search OpenCorporates officer records by name and optional jurisdiction.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    jurisdictionCode: Property.ShortText({ displayName: 'Jurisdiction Code', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return openCorporatesRequest(context.auth, '/officers/search', clean({
      q: props.query,
      jurisdiction_code: props.jurisdictionCode,
      page: props.page ?? 1,
      per_page: props.perPage ?? 30,
    }))
  },
})

const listJurisdictionsAction = createAction({
  name: 'list_jurisdictions',
  displayName: 'List Jurisdictions',
  description: 'List OpenCorporates jurisdiction codes for company and officer searches.',
  requireAuth: true,
  props: {},
  async run(context) {
    return openCorporatesRequest(context.auth, '/jurisdictions')
  },
})

export const opencorporates = createPiece({
  displayName: 'OpenCorporates',
  description: 'Search global company, filing, officer, and jurisdiction data from OpenCorporates.',
  logoUrl: 'https://weavz.io/integrations/opencorporates.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchCompaniesAction, getCompanyAction, listCompanyFilingsAction, listCompanyOfficersAction, searchOfficersAction, listJurisdictionsAction],
  triggers: [],
})
