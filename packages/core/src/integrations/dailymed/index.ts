import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://dailymed.nlm.nih.gov/dailymed/services/v2'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: Record<string, QueryValue> = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function pageSize(value: unknown, fallback = 25): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(1, Math.min(100, Math.trunc(numeric)))
}

async function dailyMedGet(path: string, query?: Record<string, QueryValue>) {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`DailyMed API error (${response.status}): ${text || response.statusText}`)
  return text ? JSON.parse(text) : {}
}

const searchSplsAction = createAction({
  name: 'search_spls',
  displayName: 'Search SPL Drug Labels',
  description: 'Search DailyMed current structured product labels with targeted drug, NDC, RxCUI, class, or update filters.',
  requireAuth: false,
  props: {
    drugName: Property.ShortText({ displayName: 'Drug Name', required: false }),
    ndc: Property.ShortText({ displayName: 'NDC', required: false }),
    rxcui: Property.ShortText({ displayName: 'RxCUI', required: false }),
    classCode: Property.ShortText({ displayName: 'Drug Class Code', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'YYYY-MM-DD if supported by the SPL resource filter.', required: false }),
    pagesize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      drugName?: string
      ndc?: string
      rxcui?: string
      classCode?: string
      updatedSince?: string
      pagesize?: number
      page?: number
    }
    if (!props.drugName && !props.ndc && !props.rxcui && !props.classCode && !props.updatedSince) {
      throw new Error('Provide at least one DailyMed search filter.')
    }
    return dailyMedGet('/spls.json', {
      drug_name: props.drugName,
      ndc: props.ndc,
      rxcui: props.rxcui,
      drug_class_code: props.classCode,
      published_date: props.updatedSince,
      pagesize: pageSize(props.pagesize),
      page: Math.max(1, Number(props.page ?? 1)),
    })
  },
})

const getSplAction = createAction({
  name: 'get_spl',
  displayName: 'Get SPL Drug Label',
  description: 'Get one DailyMed SPL document by SET ID.',
  requireAuth: false,
  props: {
    setId: Property.ShortText({ displayName: 'SET ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { setId: string }
    return dailyMedGet(`/spls/${encodeURIComponent(props.setId)}.json`)
  },
})

const listNdcsForSplAction = createAction({
  name: 'list_ndcs_for_spl',
  displayName: 'List NDCs For SPL',
  description: 'List NDC package codes associated with one DailyMed SPL SET ID.',
  requireAuth: false,
  props: {
    setId: Property.ShortText({ displayName: 'SET ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { setId: string }
    return dailyMedGet(`/spls/${encodeURIComponent(props.setId)}/ndcs.json`)
  },
})

const listSplMediaAction = createAction({
  name: 'list_spl_media',
  displayName: 'List SPL Media',
  description: 'List DailyMed media links for one SPL SET ID.',
  requireAuth: false,
  props: {
    setId: Property.ShortText({ displayName: 'SET ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { setId: string }
    return dailyMedGet(`/spls/${encodeURIComponent(props.setId)}/media.json`)
  },
})

const listDrugNamesAction = createAction({
  name: 'list_drug_names',
  displayName: 'List Drug Names',
  description: 'List DailyMed drug names with optional prefix search.',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Name Contains', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name?: string }
    return dailyMedGet('/drugnames.json', { drug_name: props.name })
  },
})

export const dailymed = createPiece({
  displayName: 'DailyMed',
  description: 'NIH/NLM current structured product labels, NDC mappings, drug names, and SPL media.',
  logoUrl: 'https://weavz.io/integrations/dailymed.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchSplsAction, getSplAction, listNdcsForSplAction, listSplMediaAction, listDrugNamesAction],
  triggers: [],
})
