import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.grants.gov/v1/api'

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function mergeBody(base: JsonObject, extra: unknown): JsonObject {
  return { ...base, ...(isRecord(extra) ? extra : {}) }
}

async function grantsRequest(path: string, body: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Grants.gov API error (${response.status}): ${text || response.statusText}`)
  return data
}

function opportunityRows(data: unknown): JsonObject[] {
  if (!isRecord(data)) return []
  const candidates = [
    data.oppHits,
    data.opportunities,
    data.data,
    isRecord(data.data) ? data.data.oppHits : undefined,
    isRecord(data.result) ? data.result.oppHits : undefined,
    isRecord(data.searchResult) ? data.searchResult.oppHits : undefined,
  ]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate as JsonObject[]
  }
  return []
}

function opportunityKey(row: JsonObject): string {
  return String(row.id ?? row.opportunityId ?? row.oppId ?? row.number ?? row.opportunityNumber ?? '')
}

const searchOpportunitiesAction = createAction({
  name: 'search_opportunities',
  displayName: 'Search Opportunities',
  description: 'Search Grants.gov public funding opportunities with the unauthenticated search2 endpoint.',
  requireAuth: false,
  props: {
    keyword: Property.ShortText({ displayName: 'Keyword', required: false }),
    opportunityNumber: Property.ShortText({ displayName: 'Opportunity Number', required: false }),
    assistanceListingNumber: Property.ShortText({ displayName: 'Assistance Listing Number', description: 'Formerly CFDA number.', required: false }),
    agencies: Property.ShortText({ displayName: 'Agencies', description: 'Comma-separated agency codes.', required: false }),
    opportunityStatuses: Property.ShortText({ displayName: 'Opportunity Statuses', description: 'Comma-separated statuses such as forecasted, posted, closed, archived.', required: false, defaultValue: 'forecasted|posted' }),
    fundingCategories: Property.ShortText({ displayName: 'Funding Categories', required: false }),
    eligibilities: Property.ShortText({ displayName: 'Eligibilities', required: false }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 25 }),
    startRecordNum: Property.Number({ displayName: 'Start Record Number', required: false, defaultValue: 0 }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false, defaultValue: 'openDate' }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
    additionalCriteria: Property.Json({ displayName: 'Additional Criteria', description: 'Optional official search2 request fields not modeled above.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return grantsRequest('/search2', mergeBody(clean({
      keyword: props.keyword,
      oppNum: props.opportunityNumber,
      cfda: props.assistanceListingNumber,
      agencies: props.agencies,
      oppStatuses: props.opportunityStatuses ?? 'forecasted|posted',
      fundingCategories: props.fundingCategories,
      eligibilities: props.eligibilities,
      rows: props.rows ?? 25,
      startRecordNum: props.startRecordNum ?? 0,
      sortBy: props.sortBy ?? 'openDate',
      sortOrder: props.sortOrder ?? 'desc',
    }), props.additionalCriteria))
  },
})

const fetchOpportunityAction = createAction({
  name: 'fetch_opportunity',
  displayName: 'Fetch Opportunity',
  description: 'Fetch full Grants.gov opportunity details by opportunity ID.',
  requireAuth: false,
  props: {
    opportunityId: Property.ShortText({ displayName: 'Opportunity ID', required: true }),
  },
  async run(context) {
    return grantsRequest('/fetchOpportunity', { opportunityId: (context.propsValue as JsonObject).opportunityId })
  },
})

const newOpportunityTrigger = createTrigger({
  name: 'new_opportunity',
  displayName: 'New Grant Opportunity',
  description: 'Triggers when a new Grants.gov opportunity ID appears for a public search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    keyword: Property.ShortText({ displayName: 'Keyword', required: false }),
    agencies: Property.ShortText({ displayName: 'Agencies', required: false }),
    opportunityStatuses: Property.ShortText({ displayName: 'Opportunity Statuses', required: false, defaultValue: 'forecasted|posted' }),
    fundingCategories: Property.ShortText({ displayName: 'Funding Categories', required: false }),
    eligibilities: Property.ShortText({ displayName: 'Eligibilities', required: false }),
  },
  sampleData: { opportunityId: '123456', opportunityNumber: 'EPA-EXAMPLE-2026', title: 'Example Funding Opportunity' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await grantsRequest('/search2', clean({
      keyword: props.keyword,
      agencies: props.agencies,
      oppStatuses: props.opportunityStatuses ?? 'forecasted|posted',
      fundingCategories: props.fundingCategories,
      eligibilities: props.eligibilities,
      rows: 100,
      startRecordNum: 0,
      sortBy: 'openDate',
      sortOrder: 'desc',
    }))
    await context.store.put('seenIds', opportunityRows(data).map(opportunityKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await grantsRequest('/search2', clean({
      keyword: props.keyword,
      agencies: props.agencies,
      oppStatuses: props.opportunityStatuses ?? 'forecasted|posted',
      fundingCategories: props.fundingCategories,
      eligibilities: props.eligibilities,
      rows: 100,
      startRecordNum: 0,
      sortBy: 'openDate',
      sortOrder: 'desc',
    }))
    const rows = opportunityRows(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = rows.map(opportunityKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return rows.filter(row => !seen.has(opportunityKey(row)))
  },
})

export const grantsGov = createPiece({
  displayName: 'Grants.gov',
  description: 'Search and fetch official Grants.gov federal funding opportunities.',
  logoUrl: 'https://weavz.io/integrations/grants-gov.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchOpportunitiesAction, fetchOpportunityAction],
  triggers: [newOpportunityTrigger],
})
