import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://api.fda.gov'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function limit(value: unknown, fallback = 10): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(1, Math.min(100, Math.trunc(numeric)))
}

async function openFdaRequest(path: string, query: Record<string, QueryValue>) {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`openFDA API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchDrugLabelsAction = createAction({
  name: 'search_drug_labels',
  displayName: 'Search Drug Labels',
  description: 'Search public FDA structured product labels. Use targeted search terms; this endpoint does not contain patient PHI.',
  requireAuth: false,
  props: {
    search: Property.ShortText({ displayName: 'Search Query', description: 'openFDA search syntax, for example openfda.brand_name:"Advil".', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { search: string; limit?: number; skip?: number }
    return openFdaRequest('/drug/label.json', { search: props.search, limit: limit(props.limit), skip: Math.max(0, Number(props.skip ?? 0)) })
  },
})

const searchDrugAdverseEventsAction = createAction({
  name: 'search_drug_adverse_events',
  displayName: 'Search Drug Adverse Events',
  description: 'Search public FAERS drug adverse event reports by precise openFDA query.',
  requireAuth: false,
  props: {
    search: Property.ShortText({ displayName: 'Search Query', description: 'Example: patient.drug.openfda.brand_name:"Lipitor".', required: true }),
    countField: Property.ShortText({ displayName: 'Count Field', description: 'Optional openFDA count field such as patient.reaction.reactionmeddrapt.exact.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { search: string; countField?: string; limit?: number; skip?: number }
    return openFdaRequest('/drug/event.json', {
      search: props.search,
      count: props.countField,
      limit: props.countField ? undefined : limit(props.limit),
      skip: props.countField ? undefined : Math.max(0, Number(props.skip ?? 0)),
    })
  },
})

const searchDrugRecallsAction = createAction({
  name: 'search_drug_recalls',
  displayName: 'Search Drug Recalls',
  description: 'Search FDA drug enforcement/recall reports by recall number, firm, product, classification, or date query.',
  requireAuth: false,
  props: {
    search: Property.ShortText({ displayName: 'Search Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { search: string; limit?: number; skip?: number }
    return openFdaRequest('/drug/enforcement.json', { search: props.search, limit: limit(props.limit), skip: Math.max(0, Number(props.skip ?? 0)) })
  },
})

const searchDeviceRecallsAction = createAction({
  name: 'search_device_recalls',
  displayName: 'Search Device Recalls',
  description: 'Search FDA medical device enforcement reports by precise openFDA query.',
  requireAuth: false,
  props: {
    search: Property.ShortText({ displayName: 'Search Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { search: string; limit?: number; skip?: number }
    return openFdaRequest('/device/enforcement.json', { search: props.search, limit: limit(props.limit), skip: Math.max(0, Number(props.skip ?? 0)) })
  },
})

export const openfda = createPiece({
  displayName: 'openFDA',
  description: 'Public FDA drug labels, adverse events, drug recalls, and medical device recall data.',
  logoUrl: 'https://weavz.io/integrations/openfda.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchDrugLabelsAction, searchDrugAdverseEventsAction, searchDrugRecallsAction, searchDeviceRecallsAction],
  triggers: [],
})
