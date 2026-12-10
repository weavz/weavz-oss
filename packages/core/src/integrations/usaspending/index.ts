import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.usaspending.gov/api/v2'

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function asObject(value: unknown, fallback: JsonObject = {}): JsonObject {
  return isRecord(value) ? value : fallback
}

function asArray(value: unknown, fallback: unknown[] = []): unknown[] {
  return Array.isArray(value) ? value : fallback
}

async function usaspendingRequest(path: string, body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`USAspending API error (${response.status}): ${text || response.statusText}`)
  return data
}

function awardRows(data: unknown): JsonObject[] {
  if (!isRecord(data)) return []
  const results = data.results
  return Array.isArray(results) ? results as JsonObject[] : []
}

function awardKey(row: JsonObject): string {
  return String(row['Award ID'] ?? row.generated_internal_id ?? row.award_id ?? row.piid ?? '')
}

const searchAwardsAction = createAction({
  name: 'search_awards',
  displayName: 'Search Awards',
  description: 'Search USAspending federal awards with the official spending_by_award endpoint.',
  requireAuth: false,
  props: {
    filters: Property.Json({ displayName: 'Filters', description: 'USAspending filters object, for example time_period, agencies, award_type_codes, recipient_search_text, or keywords.', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Array of award fields to return.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    sort: Property.ShortText({ displayName: 'Sort Field', required: false, defaultValue: 'Award Amount' }),
    order: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return usaspendingRequest('/search/spending_by_award/', {
      filters: asObject(props.filters),
      fields: asArray(props.fields, ['Award ID', 'Recipient Name', 'Award Amount', 'Start Date', 'End Date', 'Awarding Agency', 'Award Type']),
      page: props.page ?? 1,
      limit: props.limit ?? 25,
      sort: props.sort ?? 'Award Amount',
      order: props.order ?? 'desc',
      subawards: false,
    })
  },
})

const getAwardAction = createAction({
  name: 'get_award',
  displayName: 'Get Award',
  description: 'Get USAspending award details by generated award ID.',
  requireAuth: false,
  props: {
    awardId: Property.ShortText({ displayName: 'Award ID', description: 'USAspending generated award ID.', required: true }),
  },
  async run(context) {
    return usaspendingRequest(`/awards/${encodeURIComponent(String((context.propsValue as JsonObject).awardId))}/`)
  },
})

const spendingOverTimeAction = createAction({
  name: 'spending_over_time',
  displayName: 'Spending Over Time',
  description: 'Get USAspending totals over time for a filters object.',
  requireAuth: false,
  props: {
    filters: Property.Json({ displayName: 'Filters', required: true }),
    group: Property.StaticDropdown({
      displayName: 'Group',
      required: true,
      defaultValue: 'quarter',
      options: { options: [{ label: 'Fiscal year', value: 'fiscal_year' }, { label: 'Quarter', value: 'quarter' }, { label: 'Month', value: 'month' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return usaspendingRequest('/search/spending_over_time/', {
      filters: asObject(props.filters),
      group: props.group ?? 'quarter',
      subawards: false,
    })
  },
})

const spendingByRecipientAction = createAction({
  name: 'spending_by_recipient',
  displayName: 'Spending by Recipient',
  description: 'Get USAspending recipient rollups for a filters object.',
  requireAuth: false,
  props: {
    filters: Property.Json({ displayName: 'Filters', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return usaspendingRequest('/search/spending_by_recipient/', {
      filters: asObject(props.filters),
      page: props.page ?? 1,
      limit: props.limit ?? 25,
      subawards: false,
    })
  },
})

const awardCountAction = createAction({
  name: 'award_count_by_type',
  displayName: 'Award Count by Type',
  description: 'Count USAspending awards by award type for a filters object.',
  requireAuth: false,
  props: {
    filters: Property.Json({ displayName: 'Filters', required: true }),
  },
  async run(context) {
    return usaspendingRequest('/search/spending_by_award_count/', {
      filters: asObject((context.propsValue as JsonObject).filters),
      subawards: false,
    })
  },
})

const newAwardTrigger = createTrigger({
  name: 'new_award',
  displayName: 'New Award',
  description: 'Triggers when a new USAspending award result appears for a configured search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    filters: Property.Json({ displayName: 'Filters', description: 'USAspending filters object. Use a bounded time_period for stable polling.', required: true }),
    sort: Property.ShortText({ displayName: 'Sort Field', required: false, defaultValue: 'Start Date' }),
  },
  sampleData: { 'Award ID': 'CONT_AWD_EXAMPLE', 'Recipient Name': 'Example Recipient', 'Award Amount': 100000 },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await usaspendingRequest('/search/spending_by_award/', {
      filters: asObject(props.filters),
      fields: ['Award ID', 'Recipient Name', 'Award Amount', 'Start Date', 'End Date', 'Awarding Agency', 'Award Type'],
      page: 1,
      limit: 100,
      sort: props.sort ?? 'Start Date',
      order: 'desc',
      subawards: false,
    })
    await context.store.put('seenIds', awardRows(data).map(awardKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await usaspendingRequest('/search/spending_by_award/', {
      filters: asObject(props.filters),
      fields: ['Award ID', 'Recipient Name', 'Award Amount', 'Start Date', 'End Date', 'Awarding Agency', 'Award Type'],
      page: 1,
      limit: 100,
      sort: props.sort ?? 'Start Date',
      order: 'desc',
      subawards: false,
    })
    const items = awardRows(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(awardKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(awardKey(item)))
  },
})

export const usaspending = createPiece({
  displayName: 'USAspending.gov',
  description: 'Search U.S. federal award spending, recipients, award counts, and spending trends.',
  logoUrl: 'https://weavz.io/integrations/usaspending.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.ACCOUNTING],
  auth: PieceAuth.None(),
  actions: [searchAwardsAction, getAwardAction, spendingOverTimeAction, spendingByRecipientAction, awardCountAction],
  triggers: [newAwardTrigger],
})
