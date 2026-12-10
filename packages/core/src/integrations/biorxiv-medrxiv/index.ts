import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.biorxiv.org'
const USER_AGENT = 'weavz-integration/1.0 (https://weavz.io)'

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function serverValue(value: unknown): string {
  return value === 'medrxiv' ? 'medrxiv' : 'biorxiv'
}

function intervalValue(value: unknown): string {
  const interval = String(value ?? '').trim()
  if (!interval) throw new Error('Interval is required.')
  const dateRange = /^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/
  const recent = /^\d+d?$/
  if (!dateRange.test(interval) && !recent.test(interval)) {
    throw new Error('Interval must be YYYY-MM-DD/YYYY-MM-DD, a recent article count such as 100, or a recent day count such as 7d.')
  }
  return interval
}

function encodePath(value: string): string {
  return value.split('/').map(part => encodeURIComponent(part)).join('/')
}

async function biorxivGet(path: string, query: JsonObject = {}): Promise<unknown> {
  const url = new URL(path, BASE_URL)
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
  })
  const text = await response.text()
  let body: unknown = text
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  if (!response.ok) {
    throw new Error(`bioRxiv/medRxiv API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

const serverProp = Property.StaticDropdown({
  displayName: 'Server',
  required: false,
  defaultValue: 'biorxiv',
  options: {
    options: [
      { label: 'bioRxiv', value: 'biorxiv' },
      { label: 'medRxiv', value: 'medrxiv' },
    ],
  },
})

const intervalProp = Property.ShortText({
  displayName: 'Interval',
  description: 'YYYY-MM-DD/YYYY-MM-DD, a recent article count such as 100, or a recent day count such as 7d.',
  required: true,
})

const cursorProp = Property.Number({
  displayName: 'Cursor',
  description: 'Numeric pagination cursor. The API returns up to 100 records per call.',
  required: false,
  defaultValue: 0,
})

const listPreprintsAction = createAction({
  name: 'list_preprints',
  displayName: 'List Preprints',
  description: 'List bioRxiv or medRxiv preprint metadata for an interval. Results are paginated by numeric cursor.',
  requireAuth: false,
  props: {
    server: serverProp,
    interval: intervalProp,
    cursor: cursorProp,
    category: Property.ShortText({ displayName: 'Category', description: 'Optional subject category, using spaces or underscores.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return biorxivGet(`/details/${serverValue(props.server)}/${intervalValue(props.interval)}/${clampInt(props.cursor, 0, 0, 1000000)}/json`, {
      category: props.category,
    })
  },
})

const getPreprintByDoiAction = createAction({
  name: 'get_preprint_by_doi',
  displayName: 'Get Preprint by DOI',
  description: 'Fetch metadata for one bioRxiv or medRxiv manuscript DOI.',
  requireAuth: false,
  props: {
    server: serverProp,
    doi: Property.ShortText({ displayName: 'DOI', description: 'Example: 10.1101/2021.04.29.21256344.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const doi = String(props.doi ?? '').trim()
    if (!doi) throw new Error('DOI is required.')
    return biorxivGet(`/details/${serverValue(props.server)}/${encodePath(doi)}/na/json`)
  },
})

const listPublicationLinksAction = createAction({
  name: 'list_publication_links',
  displayName: 'List Publication Links',
  description: 'List preprint-to-published-article metadata for bioRxiv or medRxiv records.',
  requireAuth: false,
  props: {
    server: serverProp,
    interval: intervalProp,
    cursor: cursorProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return biorxivGet(`/pubs/${serverValue(props.server)}/${intervalValue(props.interval)}/${clampInt(props.cursor, 0, 0, 1000000)}/json`)
  },
})

const getPublicationByDoiAction = createAction({
  name: 'get_publication_by_doi',
  displayName: 'Get Publication by DOI',
  description: 'Fetch publication-link metadata by preprint DOI or published DOI.',
  requireAuth: false,
  props: {
    server: serverProp,
    doi: Property.ShortText({ displayName: 'DOI', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const doi = String(props.doi ?? '').trim()
    if (!doi) throw new Error('DOI is required.')
    return biorxivGet(`/pubs/${serverValue(props.server)}/${encodePath(doi)}/na/json`)
  },
})

const summaryStatisticsAction = createAction({
  name: 'summary_statistics',
  displayName: 'Summary Statistics',
  description: 'Return monthly or yearly new/revised paper counts from the bioRxiv API.',
  requireAuth: false,
  props: {
    interval: Property.StaticDropdown({
      displayName: 'Interval',
      required: false,
      defaultValue: 'm',
      options: { options: [{ label: 'Monthly', value: 'm' }, { label: 'Yearly', value: 'y' }] },
    }),
  },
  async run(context) {
    const interval = (context.propsValue as JsonObject).interval === 'y' ? 'y' : 'm'
    return biorxivGet(`/sum/${interval}/json`)
  },
})

const usageStatisticsAction = createAction({
  name: 'usage_statistics',
  displayName: 'Usage Statistics',
  description: 'Return monthly or yearly abstract view, full text view, and PDF download counts for bioRxiv or medRxiv.',
  requireAuth: false,
  props: {
    server: serverProp,
    interval: Property.StaticDropdown({
      displayName: 'Interval',
      required: false,
      defaultValue: 'm',
      options: { options: [{ label: 'Monthly', value: 'm' }, { label: 'Yearly', value: 'y' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const interval = props.interval === 'y' ? 'y' : 'm'
    return biorxivGet(`/usage/${interval}/${serverValue(props.server)}/json`)
  },
})

export const biorxivMedrxiv = createPiece({
  displayName: 'bioRxiv/medRxiv',
  description: 'Open preprint metadata, publication links, and usage statistics from bioRxiv and medRxiv.',
  logoUrl: 'https://weavz.io/integrations/biorxiv-medrxiv.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [
    listPreprintsAction,
    getPreprintByDoiAction,
    listPublicationLinksAction,
    getPublicationByDoiAction,
    summaryStatisticsAction,
    usageStatisticsAction,
  ],
  triggers: [],
})
