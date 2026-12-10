import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.company-information.service.gov.uk'

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Companies House API key. Sent with HTTP Basic authentication as the username.',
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

async function companiesHouseRequest(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const token = btoa(`${secretTextValue(authValue, 'Companies House API key')}:`)
  const response = await fetch(`${BASE_URL}${appendQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${token}`,
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Companies House API error (${response.status}): ${text || response.statusText}`)
  return data
}

function filingItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const items = (data as JsonObject).items
  return Array.isArray(items) ? items as JsonObject[] : []
}

function filingKey(row: JsonObject): string {
  return String(row.transaction_id ?? row.barcode ?? row.links ?? '')
}

const searchCompaniesAction = createAction({
  name: 'search_companies',
  displayName: 'Search Companies',
  description: 'Search UK Companies House live company records by name or company number.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 20 }),
    startIndex: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return companiesHouseRequest(context.auth, '/search/companies', clean({
      q: props.query,
      items_per_page: props.itemsPerPage ?? 20,
      start_index: props.startIndex ?? 0,
    }))
  },
})

const getCompanyProfileAction = createAction({
  name: 'get_company_profile',
  displayName: 'Get Company Profile',
  description: 'Get a Companies House company profile by company number.',
  requireAuth: true,
  props: {
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
  },
  async run(context) {
    return companiesHouseRequest(context.auth, `/company/${encodeURIComponent(String((context.propsValue as JsonObject).companyNumber))}`)
  },
})

const listFilingHistoryAction = createAction({
  name: 'list_filing_history',
  displayName: 'List Filing History',
  description: 'List Companies House filing history for a company.',
  requireAuth: true,
  props: {
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
    category: Property.ShortText({ displayName: 'Category', description: 'Optional filing category such as accounts, confirmation-statement, mortgage, officers, or insolvency.', required: false }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 25 }),
    startIndex: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return companiesHouseRequest(context.auth, `/company/${encodeURIComponent(String(props.companyNumber))}/filing-history`, clean({
      category: props.category,
      items_per_page: props.itemsPerPage ?? 25,
      start_index: props.startIndex ?? 0,
    }))
  },
})

const listOfficersAction = createAction({
  name: 'list_officers',
  displayName: 'List Officers',
  description: 'List current and historical company officers from Companies House.',
  requireAuth: true,
  props: {
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
    registerType: Property.ShortText({ displayName: 'Register Type', required: false }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 35 }),
    startIndex: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return companiesHouseRequest(context.auth, `/company/${encodeURIComponent(String(props.companyNumber))}/officers`, clean({
      register_type: props.registerType,
      items_per_page: props.itemsPerPage ?? 35,
      start_index: props.startIndex ?? 0,
    }))
  },
})

const listPersonsWithSignificantControlAction = createAction({
  name: 'list_persons_with_significant_control',
  displayName: 'List Persons with Significant Control',
  description: 'List Companies House persons with significant control for a company.',
  requireAuth: true,
  props: {
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
    itemsPerPage: Property.Number({ displayName: 'Items Per Page', required: false, defaultValue: 25 }),
    startIndex: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return companiesHouseRequest(context.auth, `/company/${encodeURIComponent(String(props.companyNumber))}/persons-with-significant-control`, clean({
      items_per_page: props.itemsPerPage ?? 25,
      start_index: props.startIndex ?? 0,
    }))
  },
})

const newFilingTrigger = createTrigger({
  name: 'new_filing',
  displayName: 'New Company Filing',
  description: 'Triggers when a new Companies House filing appears for a company after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    companyNumber: Property.ShortText({ displayName: 'Company Number', required: true }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
  },
  sampleData: { transaction_id: 'MzA0OTc5NTQ2N2FkaXF6a2N4', type: 'AA', date: '2026-06-22' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await companiesHouseRequest(context.auth, `/company/${encodeURIComponent(String(props.companyNumber))}/filing-history`, clean({
      category: props.category,
      items_per_page: 50,
    }))
    await context.store.put('seenIds', filingItems(data).map(filingKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await companiesHouseRequest(context.auth, `/company/${encodeURIComponent(String(props.companyNumber))}/filing-history`, clean({
      category: props.category,
      items_per_page: 50,
    }))
    const items = filingItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(filingKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(filingKey(item)))
  },
})

export const companiesHouse = createPiece({
  displayName: 'Companies House',
  description: 'Search UK Companies House company profiles, officers, PSC records, and filing history.',
  logoUrl: 'https://weavz.io/integrations/companies-house.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchCompaniesAction, getCompanyProfileAction, listFilingHistoryAction, listOfficersAction, listPersonsWithSignificantControlAction],
  triggers: [newFilingTrigger],
})
