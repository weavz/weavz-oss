import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
const BASE_URL = 'https://apis.accela.com/v4'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

async function accelaRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(compactObject(options.query || {}))) url.searchParams.set(key, String(value))
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: { Authorization: `Bearer ${oauthAccessToken(auth, 'Accela OAuth access token')}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Accela API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Accela Civic Platform records with module/status filters.',
  requireAuth: true,
  props: {
    module: Property.ShortText({ displayName: 'Module', description: 'For example ServiceRequest, Building, Planning, or Enforcement.', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    openedDateFrom: Property.ShortText({ displayName: 'Opened Date From', required: false }),
    openedDateTo: Property.ShortText({ displayName: 'Opened Date To', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return accelaRequest(context.auth, '/records', {
      query: compactObject({ module: props.module, status: props.status, openedDateFrom: props.openedDateFrom, openedDateTo: props.openedDateTo, limit: boundedNumber(props.limit, 50, 1, 100), offset: boundedNumber(props.offset, 0, 0, 100000) }),
    })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one Accela record by ID.',
  requireAuth: true,
  props: { recordId: Property.ShortText({ displayName: 'Record ID', required: true }) },
  async run(context) {
    const { recordId } = context.propsValue as { recordId: string }
    return accelaRequest(context.auth, `/records/${encodeURIComponent(recordId)}`)
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create an Accela record using a payload shaped for POST /v4/records.',
  requireAuth: true,
  props: { record: Property.Json({ displayName: 'Record Payload', description: 'Accela record payload for POST /v4/records.', required: true }) },
  async run(context) {
    const { record } = context.propsValue as { record: JsonObject }
    return accelaRequest(context.auth, '/records', { method: 'POST', body: record })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update an Accela record by ID using PUT /v4/records/{id}.',
  requireAuth: true,
  props: {
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    record: Property.Json({ displayName: 'Record Fields', required: true }),
  },
  async run(context) {
    const { recordId, record } = context.propsValue as { recordId: string; record: JsonObject }
    return accelaRequest(context.auth, `/records/${encodeURIComponent(recordId)}`, { method: 'PUT', body: record })
  },
})

const deleteRecordsAction = createAction({
  name: 'delete_records',
  displayName: 'Delete Records',
  description: 'Delete one or more Accela records by comma-delimited IDs.',
  requireAuth: true,
  props: { recordIds: Property.ShortText({ displayName: 'Record IDs', description: 'Comma-delimited record IDs for DELETE /v4/records/{ids}.', required: true }) },
  async run(context) {
    const { recordIds } = context.propsValue as { recordIds: string }
    return accelaRequest(context.auth, `/records/${encodeURIComponent(recordIds)}`, { method: 'DELETE' })
  },
})

const listInspectionsAction = createAction({
  name: 'list_inspections',
  displayName: 'List Inspections',
  description: 'List Accela inspections with optional record, status, and date filters.',
  requireAuth: true,
  props: {
    recordId: Property.ShortText({ displayName: 'Record ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    scheduledDateFrom: Property.ShortText({ displayName: 'Scheduled Date From', required: false }),
    scheduledDateTo: Property.ShortText({ displayName: 'Scheduled Date To', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return accelaRequest(context.auth, '/inspections', {
      query: compactObject({ recordId: props.recordId, status: props.status, scheduledDateFrom: props.scheduledDateFrom, scheduledDateTo: props.scheduledDateTo, limit: boundedNumber(props.limit, 50, 1, 100), offset: boundedNumber(props.offset, 0, 0, 100000) }),
    })
  },
})

const scheduleInspectionAction = createAction({
  name: 'schedule_inspection',
  displayName: 'Schedule Inspection',
  description: 'Schedule an Accela inspection using POST /v4/inspections/schedule.',
  requireAuth: true,
  props: { inspection: Property.Json({ displayName: 'Inspection Payload', required: true }) },
  async run(context) {
    const { inspection } = context.propsValue as { inspection: JsonObject }
    return accelaRequest(context.auth, '/inspections/schedule', { method: 'POST', body: inspection })
  },
})

const cancelInspectionsAction = createAction({
  name: 'cancel_inspections',
  displayName: 'Cancel Inspections',
  description: 'Cancel Accela inspections by comma-delimited IDs.',
  requireAuth: true,
  props: { inspectionIds: Property.ShortText({ displayName: 'Inspection IDs', required: true }) },
  async run(context) {
    const { inspectionIds } = context.propsValue as { inspectionIds: string }
    return accelaRequest(context.auth, `/inspections/${encodeURIComponent(inspectionIds)}/cancel`, { method: 'DELETE' })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Accela contacts.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return accelaRequest(context.auth, '/contacts', { query: compactObject({ email: props.email, firstName: props.firstName, lastName: props.lastName, limit: boundedNumber(props.limit, 50, 1, 100) }) })
  },
})

const recordUpdatedTrigger = createTrigger({
  name: 'record_updated',
  displayName: 'Record Updated',
  description: 'Poll Accela records opened or updated after the last run. First run stores a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    module: Property.ShortText({ displayName: 'Module', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  sampleData: { id: 'REC-001', status: { value: 'Submitted' }, openedDate: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('accela:record:lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('accela:record:lastPoll') },
  async run(context) {
    const lastPoll = await context.store.get<string>('accela:record:lastPoll')
    const nextPoll = new Date().toISOString()
    if (!lastPoll) {
      await context.store.put('accela:record:lastPoll', nextPoll)
      return []
    }
    const { module, status } = context.propsValue as { module?: string; status?: string }
    const data = await accelaRequest(context.auth, '/records', { query: compactObject({ module, status, openedDateFrom: lastPoll, limit: 100 }) }) as JsonObject
    await context.store.put('accela:record:lastPoll', nextPoll)
    return Array.isArray(data.result) ? data.result : Array.isArray(data.records) ? data.records : []
  },
})

export const accela = createPiece({
  displayName: 'Accela',
  description: 'Manage Accela Civic Platform records, inspections, and contacts through Construct API v4.',
  logoUrl: 'https://weavz.io/integrations/accela.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Accela OAuth2',
    description: 'Connect Accela Civic Platform using Construct API OAuth2.',
    required: true,
    authUrl: 'https://auth.accela.com/oauth2/authorize',
    tokenUrl: 'https://auth.accela.com/oauth2/token',
    scope: ['records', 'inspections', 'contacts'],
  }),
  actions: [listRecordsAction, getRecordAction, createRecordAction, updateRecordAction, deleteRecordsAction, listInspectionsAction, scheduleInspectionAction, cancelInspectionsAction, listContactsAction],
  triggers: [recordUpdatedTrigger],
})
