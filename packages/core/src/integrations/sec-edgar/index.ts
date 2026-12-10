import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type SecAuth = {
  userAgent: string
}

const DATA_BASE_URL = 'https://data.sec.gov'
const WWW_BASE_URL = 'https://www.sec.gov'

const auth = PieceAuth.CustomAuth({
  description: 'SEC fair-access User-Agent, including app name and contact email.',
  props: {
    userAgent: Property.ShortText({
      displayName: 'User-Agent',
      description: 'Descriptive SEC User-Agent, for example "ExampleApp admin@example.com".',
      required: true,
    }),
  },
  required: true,
})

function cik(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '').padStart(10, '0')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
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

async function secRequest(authValue: unknown, baseUrl: string, path: string, params?: JsonObject): Promise<unknown> {
  const props = customAuthProps<SecAuth>(authValue, 'SEC EDGAR authentication')
  const response = await fetch(`${baseUrl}${appendQuery(path, params)}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': props.userAgent,
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`SEC EDGAR API error (${response.status}): ${text || response.statusText}`)
  return data
}

function recentFilings(data: unknown): JsonObject[] {
  if (!isRecord(data) || !isRecord(data.filings) || !isRecord(data.filings.recent)) return []
  const recent = data.filings.recent
  const accessionNumbers = Array.isArray(recent.accessionNumber) ? recent.accessionNumber as unknown[] : []
  return accessionNumbers.map((accessionNumber, index) => ({
    accessionNumber,
    filingDate: Array.isArray(recent.filingDate) ? recent.filingDate[index] : undefined,
    reportDate: Array.isArray(recent.reportDate) ? recent.reportDate[index] : undefined,
    acceptanceDateTime: Array.isArray(recent.acceptanceDateTime) ? recent.acceptanceDateTime[index] : undefined,
    act: Array.isArray(recent.act) ? recent.act[index] : undefined,
    form: Array.isArray(recent.form) ? recent.form[index] : undefined,
    fileNumber: Array.isArray(recent.fileNumber) ? recent.fileNumber[index] : undefined,
    filmNumber: Array.isArray(recent.filmNumber) ? recent.filmNumber[index] : undefined,
    items: Array.isArray(recent.items) ? recent.items[index] : undefined,
    size: Array.isArray(recent.size) ? recent.size[index] : undefined,
    isXBRL: Array.isArray(recent.isXBRL) ? recent.isXBRL[index] : undefined,
    primaryDocument: Array.isArray(recent.primaryDocument) ? recent.primaryDocument[index] : undefined,
    primaryDocDescription: Array.isArray(recent.primaryDocDescription) ? recent.primaryDocDescription[index] : undefined,
  }))
}

const getCompanySubmissionsAction = createAction({
  name: 'get_company_submissions',
  displayName: 'Get Company Submissions',
  description: 'Get SEC EDGAR submissions metadata by CIK.',
  requireAuth: true,
  props: {
    cik: Property.ShortText({ displayName: 'CIK', required: true }),
  },
  async run(context) {
    return secRequest(context.auth, DATA_BASE_URL, `/submissions/CIK${cik((context.propsValue as JsonObject).cik)}.json`)
  },
})

const getCompanyFactsAction = createAction({
  name: 'get_company_facts',
  displayName: 'Get Company Facts',
  description: 'Get SEC XBRL company facts by CIK.',
  requireAuth: true,
  props: {
    cik: Property.ShortText({ displayName: 'CIK', required: true }),
  },
  async run(context) {
    return secRequest(context.auth, DATA_BASE_URL, `/api/xbrl/companyfacts/CIK${cik((context.propsValue as JsonObject).cik)}.json`)
  },
})

const getCompanyConceptAction = createAction({
  name: 'get_company_concept',
  displayName: 'Get Company Concept',
  description: 'Get one SEC XBRL company concept by CIK, taxonomy, and tag.',
  requireAuth: true,
  props: {
    cik: Property.ShortText({ displayName: 'CIK', required: true }),
    taxonomy: Property.ShortText({ displayName: 'Taxonomy', required: true, defaultValue: 'us-gaap' }),
    tag: Property.ShortText({ displayName: 'Tag', required: true, defaultValue: 'AccountsPayableCurrent' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return secRequest(context.auth, DATA_BASE_URL, `/api/xbrl/companyconcept/CIK${cik(props.cik)}/${encodeURIComponent(String(props.taxonomy))}/${encodeURIComponent(String(props.tag))}.json`)
  },
})

const getXbrlFrameAction = createAction({
  name: 'get_xbrl_frame',
  displayName: 'Get XBRL Frame',
  description: 'Get SEC XBRL frame data by taxonomy, tag, unit, and period frame.',
  requireAuth: true,
  props: {
    taxonomy: Property.ShortText({ displayName: 'Taxonomy', required: true, defaultValue: 'us-gaap' }),
    tag: Property.ShortText({ displayName: 'Tag', required: true, defaultValue: 'AccountsPayableCurrent' }),
    unit: Property.ShortText({ displayName: 'Unit', required: true, defaultValue: 'USD' }),
    frame: Property.ShortText({ displayName: 'Frame', description: 'For example CY2024Q1I or CY2024.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return secRequest(context.auth, DATA_BASE_URL, `/api/xbrl/frames/${encodeURIComponent(String(props.taxonomy))}/${encodeURIComponent(String(props.tag))}/${encodeURIComponent(String(props.unit))}/${encodeURIComponent(String(props.frame))}.json`)
  },
})

const listCompanyTickersAction = createAction({
  name: 'list_company_tickers',
  displayName: 'List Company Tickers',
  description: 'Get the SEC company tickers reference file for ticker-to-CIK lookup.',
  requireAuth: true,
  props: {},
  async run(context) {
    return secRequest(context.auth, WWW_BASE_URL, '/files/company_tickers.json')
  },
})

const newCompanyFilingTrigger = createTrigger({
  name: 'new_company_filing',
  displayName: 'New Company Filing',
  description: 'Triggers when a new SEC EDGAR accession number appears for a CIK after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    cik: Property.ShortText({ displayName: 'CIK', required: true }),
    form: Property.ShortText({ displayName: 'Form', description: 'Optional exact form filter such as 10-K, 10-Q, 8-K, or S-1.', required: false }),
  },
  sampleData: { accessionNumber: '0000000000-26-000001', filingDate: '2026-06-22', form: '10-K' },
  async onEnable(context) {
    const data = await secRequest(context.auth, DATA_BASE_URL, `/submissions/CIK${cik((context.propsValue as JsonObject).cik)}.json`)
    const props = context.propsValue as JsonObject
    const items = recentFilings(data).filter(item => !props.form || item.form === props.form)
    await context.store.put('seenIds', items.map(item => String(item.accessionNumber)).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await secRequest(context.auth, DATA_BASE_URL, `/submissions/CIK${cik(props.cik)}.json`)
    const items = recentFilings(data).filter(item => !props.form || item.form === props.form)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(item => String(item.accessionNumber)).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(String(item.accessionNumber)))
  },
})

export const secEdgar = createPiece({
  displayName: 'SEC EDGAR',
  description: 'Access official SEC EDGAR submissions, company facts, company concepts, frames, and ticker reference data.',
  logoUrl: 'https://weavz.io/integrations/sec-edgar.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [getCompanySubmissionsAction, getCompanyFactsAction, getCompanyConceptAction, getXbrlFrameAction, listCompanyTickersAction],
  triggers: [newCompanyFilingTrigger],
})
