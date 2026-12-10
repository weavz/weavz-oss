import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://clinicaltrials.gov/api/v2'

type JsonObject = Record<string, unknown>

function addText(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'string' && value.trim()) params.set(key, value.trim())
}

function addNumber(params: URLSearchParams, key: string, value: unknown): void {
  if (typeof value === 'number' && Number.isFinite(value)) params.set(key, String(Math.floor(value)))
}

function query(params: URLSearchParams): string {
  const value = params.toString()
  return value ? `?${value}` : ''
}

function studiesFrom(response: unknown): JsonObject[] {
  const object = response && typeof response === 'object' ? response as JsonObject : {}
  return Array.isArray(object.studies) ? object.studies.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item)) : []
}

function lastUpdated(study: JsonObject): string | undefined {
  const protocol = study.protocolSection as JsonObject | undefined
  const status = protocol?.statusModule as JsonObject | undefined
  const lastUpdate = status?.lastUpdatePostDateStruct as JsonObject | undefined
  return typeof lastUpdate?.date === 'string' ? lastUpdate.date : undefined
}

function nctId(study: JsonObject): string {
  const protocol = study.protocolSection as JsonObject | undefined
  const identification = protocol?.identificationModule as JsonObject | undefined
  const id = identification?.nctId
  return typeof id === 'string' && id ? id : JSON.stringify(study).slice(0, 120)
}

function todayDate(): string {
  return new Date().toISOString().slice(0, 10)
}

type UpdateCursor = {
  cursorDate: string
  seenIds: string[]
}

function updateCursor(value: unknown): UpdateCursor {
  if (typeof value === 'string' && value) return { cursorDate: value.slice(0, 10), seenIds: [] }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const object = value as JsonObject
    return {
      cursorDate: typeof object.cursorDate === 'string' && object.cursorDate ? object.cursorDate : todayDate(),
      seenIds: Array.isArray(object.seenIds) ? object.seenIds.map(String) : [],
    }
  }
  return { cursorDate: todayDate(), seenIds: [] }
}

function updatedStudiesQuery(props: JsonObject): string {
  const params = new URLSearchParams()
  addText(params, 'query.term', props.queryTerm)
  addText(params, 'query.cond', props.condition)
  addText(params, 'filter.overallStatus', props.overallStatus)
  addNumber(params, 'pageSize', props.pageSize)
  params.set('sort', 'LastUpdatePostDate:desc')
  params.set('format', 'json')
  return `/studies${query(params)}`
}

async function clinicalTrialsRequest(path: string) {
  const response = await fetch(`${BASE_URL}${path}`, { headers: { Accept: 'application/json' } })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`ClinicalTrials.gov API error (${response.status}): ${text}`)
  return data
}

const searchStudiesAction = createAction({
  name: 'search_studies',
  displayName: 'Search Studies',
  description: 'Search ClinicalTrials.gov studies with v2 API filters and cursor pagination.',
  requireAuth: false,
  props: {
    queryTerm: Property.ShortText({ displayName: 'Query Term', description: 'General search query.', required: true }),
    condition: Property.ShortText({ displayName: 'Condition', required: false }),
    intervention: Property.ShortText({ displayName: 'Intervention', required: false }),
    location: Property.ShortText({ displayName: 'Location', required: false }),
    overallStatus: Property.ShortText({ displayName: 'Overall Status', description: 'Comma-separated statuses such as RECRUITING,ACTIVE_NOT_RECRUITING.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum studies to return.', required: false, defaultValue: 10 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Example: LastUpdatePostDate:desc.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addText(params, 'query.term', props.queryTerm)
    addText(params, 'query.cond', props.condition)
    addText(params, 'query.intr', props.intervention)
    addText(params, 'query.locn', props.location)
    addText(params, 'filter.overallStatus', props.overallStatus)
    addNumber(params, 'pageSize', props.pageSize)
    addText(params, 'pageToken', props.pageToken)
    addText(params, 'sort', props.sort)
    params.set('format', 'json')
    return clinicalTrialsRequest(`/studies${query(params)}`)
  },
})

const getStudyAction = createAction({
  name: 'get_study',
  displayName: 'Get Study',
  description: 'Get one ClinicalTrials.gov study by NCT ID.',
  requireAuth: false,
  props: {
    nctId: Property.ShortText({ displayName: 'NCT ID', required: true }),
  },
  async run(context) {
    const { nctId } = context.propsValue as unknown as { nctId: string }
    return clinicalTrialsRequest(`/studies/${encodeURIComponent(nctId)}?format=json`)
  },
})

const listStudyMetadataAction = createAction({
  name: 'list_study_metadata',
  displayName: 'List Study Metadata',
  description: 'Return ClinicalTrials.gov v2 API metadata and field definitions.',
  requireAuth: false,
  props: {},
  async run() {
    return clinicalTrialsRequest('/studies/metadata')
  },
})

const updatedStudiesTrigger = createTrigger({
  name: 'updated_studies',
  displayName: 'Updated Studies',
  description: 'Poll for recently updated ClinicalTrials.gov studies matching a query.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    queryTerm: Property.ShortText({ displayName: 'Query Term', required: true }),
    condition: Property.ShortText({ displayName: 'Condition', required: false }),
    overallStatus: Property.ShortText({ displayName: 'Overall Status', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  sampleData: { protocolSection: { identificationModule: { nctId: 'NCT00000000' }, statusModule: { lastUpdatePostDateStruct: { date: '2026-01-01' } } } },
  async onEnable(context) {
    const data = await clinicalTrialsRequest(updatedStudiesQuery(context.propsValue as JsonObject))
    const today = todayDate()
    const seenIds = studiesFrom(data)
      .filter(study => lastUpdated(study) === today)
      .map(nctId)
    await context.store.put('lastUpdateCursor', { cursorDate: today, seenIds })
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonObject
    const cursor = updateCursor(await context.store.get('lastUpdateCursor') ?? await context.store.get('lastPoll'))
    const previousSeen = new Set(cursor.seenIds)
    const data = await clinicalTrialsRequest(updatedStudiesQuery(props))
    const studies = studiesFrom(data)
    const events = studies.filter((study) => {
      const date = lastUpdated(study)
      if (!date) return false
      if (date > cursor.cursorDate) return true
      return date === cursor.cursorDate && !previousSeen.has(nctId(study))
    })
    const newestDate = studies.reduce((latest, study) => {
      const date = lastUpdated(study)
      return date && date > latest ? date : latest
    }, cursor.cursorDate)
    const seenIds = new Set(newestDate === cursor.cursorDate ? cursor.seenIds : [])
    for (const study of studies) {
      if (lastUpdated(study) === newestDate) seenIds.add(nctId(study))
    }
    await context.store.put('lastUpdateCursor', { cursorDate: newestDate, seenIds: Array.from(seenIds).slice(0, 500) })
    return events
  },
})

export const clinicaltrials = createPiece({
  displayName: 'ClinicalTrials.gov',
  description: 'Search public ClinicalTrials.gov v2 study records, metadata, and recently updated clinical research.',
  logoUrl: 'https://weavz.io/integrations/clinicaltrials.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.None(),
  actions: [searchStudiesAction, getStudyAction, listStudyMetadataAction],
  triggers: [updatedStudiesTrigger],
})
