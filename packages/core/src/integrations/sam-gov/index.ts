import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.sam.gov'

const auth = PieceAuth.SecretText({
  displayName: 'Public API Key',
  description: 'SAM.gov public API key. Sent as the api_key query parameter for public APIs.',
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

async function samRequest(authValue: unknown, path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, { ...params, api_key: secretTextValue(authValue, 'SAM.gov API key') })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`SAM.gov API error (${response.status}): ${text || response.statusText}`)
  return data
}

function opportunityItems(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const value = (data as JsonObject).opportunitiesData
  return Array.isArray(value) ? value as JsonObject[] : []
}

function opportunityKey(row: JsonObject): string {
  return String(row.noticeId ?? row.solicitationNumber ?? row.title ?? '')
}

const searchOpportunitiesAction = createAction({
  name: 'search_opportunities',
  displayName: 'Search Opportunities',
  description: 'Search SAM.gov contract opportunities with official v2 public opportunity filters.',
  requireAuth: true,
  props: {
    postedFrom: Property.ShortText({ displayName: 'Posted From', description: 'MM/DD/YYYY. Required by SAM.gov for public opportunity searches.', required: true }),
    postedTo: Property.ShortText({ displayName: 'Posted To', description: 'MM/DD/YYYY. Date range must be no more than one year.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    noticeType: Property.ShortText({ displayName: 'Notice Type', description: 'SAM.gov ptype code such as p, o, k, r, s, or a.', required: false }),
    departmentName: Property.ShortText({ displayName: 'Department Name', required: false }),
    organizationName: Property.ShortText({ displayName: 'Organization Name', required: false }),
    setAside: Property.ShortText({ displayName: 'Set-Aside Code', required: false }),
    naics: Property.ShortText({ displayName: 'NAICS', required: false }),
    psc: Property.ShortText({ displayName: 'PSC', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return samRequest(context.auth, '/opportunities/v2/search', clean({
      postedFrom: props.postedFrom,
      postedTo: props.postedTo,
      title: props.title,
      ptype: props.noticeType,
      deptname: props.departmentName,
      organizationName: props.organizationName,
      typeOfSetAside: props.setAside,
      ncode: props.naics,
      ccode: props.psc,
      limit: props.limit ?? 25,
      offset: props.offset ?? 0,
    }))
  },
})

const getOpportunityAction = createAction({
  name: 'get_opportunity',
  displayName: 'Get Opportunity',
  description: 'Get a SAM.gov opportunity by notice ID.',
  requireAuth: true,
  props: {
    noticeId: Property.ShortText({ displayName: 'Notice ID', required: true }),
  },
  async run(context) {
    return samRequest(context.auth, '/opportunities/v2/search', { noticeid: (context.propsValue as JsonObject).noticeId })
  },
})

const searchEntitiesAction = createAction({
  name: 'search_entities',
  displayName: 'Search Entities',
  description: 'Search SAM.gov Entity Management public entity records using v4 filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Free Text Query', required: false }),
    ueiSAM: Property.ShortText({ displayName: 'UEI SAM', required: false }),
    cageCode: Property.ShortText({ displayName: 'CAGE Code', required: false }),
    legalBusinessName: Property.ShortText({ displayName: 'Legal Business Name', required: false }),
    registrationStatus: Property.ShortText({ displayName: 'Registration Status', description: 'A for active or E for expired.', required: false }),
    includeSections: Property.ShortText({ displayName: 'Include Sections', description: 'Comma-separated sections such as entityRegistration,coreData,assertions,pointsOfContact.', required: false, defaultValue: 'entityRegistration,coreData' }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return samRequest(context.auth, '/entity-information/v4/entities', clean({
      q: props.query,
      ueiSAM: props.ueiSAM,
      cageCode: props.cageCode,
      legalBusinessName: props.legalBusinessName,
      registrationStatus: props.registrationStatus,
      includeSections: props.includeSections ?? 'entityRegistration,coreData',
      page: props.page ?? 1,
    }))
  },
})

const newOpportunityTrigger = createTrigger({
  name: 'new_opportunity',
  displayName: 'New Opportunity',
  description: 'Triggers when a new SAM.gov opportunity notice ID appears for a configured search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    postedFrom: Property.ShortText({ displayName: 'Posted From', description: 'MM/DD/YYYY.', required: true }),
    postedTo: Property.ShortText({ displayName: 'Posted To', description: 'MM/DD/YYYY.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    noticeType: Property.ShortText({ displayName: 'Notice Type', required: false }),
    departmentName: Property.ShortText({ displayName: 'Department Name', required: false }),
    naics: Property.ShortText({ displayName: 'NAICS', required: false }),
  },
  sampleData: { noticeId: '00000000000000000000000000000000', title: 'Example opportunity' },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const data = await samRequest(context.auth, '/opportunities/v2/search', clean({
      postedFrom: props.postedFrom,
      postedTo: props.postedTo,
      title: props.title,
      ptype: props.noticeType,
      deptname: props.departmentName,
      ncode: props.naics,
      limit: 100,
    }))
    await context.store.put('seenIds', opportunityItems(data).map(opportunityKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await samRequest(context.auth, '/opportunities/v2/search', clean({
      postedFrom: props.postedFrom,
      postedTo: props.postedTo,
      title: props.title,
      ptype: props.noticeType,
      deptname: props.departmentName,
      ncode: props.naics,
      limit: 100,
    }))
    const items = opportunityItems(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(opportunityKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(opportunityKey(item)))
  },
})

export const samGov = createPiece({
  displayName: 'SAM.gov',
  description: 'Search SAM.gov public entity registrations and federal contract opportunities.',
  logoUrl: 'https://weavz.io/integrations/sam-gov.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [searchOpportunitiesAction, getOpportunityAction, searchEntitiesAction],
  triggers: [newOpportunityTrigger],
})
