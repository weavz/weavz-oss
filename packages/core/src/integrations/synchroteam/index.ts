import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://ws.synchroteam.com/api/v3'

type SynchroteamAuth = { domain: string; apiKey: string }
type JsonRecord = Record<string, unknown>

const resources = [
  { label: 'Customers', value: 'customer' },
  { label: 'Sites / Locations', value: 'site' },
  { label: 'Equipment', value: 'equipment' },
  { label: 'Jobs', value: 'job' },
  { label: 'Contracts', value: 'contract' },
  { label: 'Job Types', value: 'jobtype' },
  { label: 'Users / Technicians', value: 'user' },
  { label: 'Parts and Services', value: 'part' },
  { label: 'Invoices', value: 'invoice' },
  { label: 'Quotations', value: 'quotation' },
  { label: 'Attachments', value: 'attachment' },
  { label: 'Tasks', value: 'task' },
]

const lifecycleOperations = [
  { label: 'Activate', value: 'activate' },
  { label: 'Deactivate', value: 'desactivate' },
  { label: 'Undelete', value: 'undelete' },
  { label: 'Cancel Job', value: 'cancel' },
  { label: 'Schedule Job', value: 'schedule' },
  { label: 'Unschedule Job', value: 'unschedule' },
  { label: 'Validate Job', value: 'validate' },
  { label: 'Start Job', value: 'start' },
  { label: 'Pause Job', value: 'pause' },
  { label: 'Confirm Job', value: 'confirm' },
  { label: 'Complete Job', value: 'complete' },
]

function parseJson(value: unknown): JsonRecord | undefined {
  if (!value) return undefined
  return typeof value === 'string' ? JSON.parse(value) as JsonRecord : value as JsonRecord
}

function addParams(url: URL, params?: JsonRecord) {
  if (!params) return
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

async function synchroteamRequest(auth: SynchroteamAuth, path: string, method = 'GET', body?: JsonRecord, query?: JsonRecord) {
  const url = new URL(`${BASE_URL}${path}`)
  addParams(url, query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${auth.domain}:${auth.apiKey}`)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Synchroteam API error (${response.status}): ${text}`)
  return data
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List Synchroteam customers, sites, equipment, jobs, users, invoices, quotations, parts, attachments, or tasks.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    changedFrom: Property.ShortText({ displayName: 'Changed From', description: 'Optional local date-time, e.g. 2026-06-22 09:00:00.', required: false }),
    queryParams: Property.Object({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, page, pageSize, changedFrom, queryParams } = context.propsValue as { resource: string; page?: number; pageSize?: number; changedFrom?: string; queryParams?: JsonRecord }
    return synchroteamRequest(context.auth as unknown as SynchroteamAuth, `/${resource}/list`, 'GET', undefined, { page, pageSize, changedFrom, ...queryParams })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Retrieve a Synchroteam record by id, num, name, myId, or other provider-supported lookup parameter.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    parameterName: Property.ShortText({ displayName: 'Lookup Parameter Name', description: 'Examples: id, num, name, myId.', required: true, defaultValue: 'id' }),
    parameterValue: Property.ShortText({ displayName: 'Lookup Parameter Value', required: true }),
  },
  async run(context) {
    const { resource, parameterName, parameterValue } = context.propsValue as { resource: string; parameterName: string; parameterValue: string }
    return synchroteamRequest(context.auth as unknown as SynchroteamAuth, `/${resource}/details`, 'GET', undefined, { [parameterName]: parameterValue })
  },
})

const sendRecordAction = createAction({
  name: 'create_or_update_record',
  displayName: 'Create or Update Record',
  description: 'Create or update a Synchroteam customer, site, equipment, job, contract, user, part, invoice, quotation, attachment, or task using the provider send endpoint.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    payload: Property.Json({ displayName: 'Payload', description: 'JSON payload for the selected resource send endpoint.', required: true }),
  },
  async run(context) {
    const { resource, payload } = context.propsValue as { resource: string; payload: unknown }
    return synchroteamRequest(context.auth as unknown as SynchroteamAuth, `/${resource}/send`, 'POST', parseJson(payload) ?? {})
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a Synchroteam record using a provider-supported lookup parameter.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: resources } }),
    parameterName: Property.ShortText({ displayName: 'Lookup Parameter Name', required: true, defaultValue: 'id' }),
    parameterValue: Property.ShortText({ displayName: 'Lookup Parameter Value', required: true }),
  },
  async run(context) {
    const { resource, parameterName, parameterValue } = context.propsValue as { resource: string; parameterName: string; parameterValue: string }
    return synchroteamRequest(context.auth as unknown as SynchroteamAuth, `/${resource}/delete`, 'DELETE', undefined, { [parameterName]: parameterValue })
  },
})

const jobLifecycleAction = createAction({
  name: 'run_lifecycle_operation',
  displayName: 'Run Lifecycle Operation',
  description: 'Run supported Synchroteam lifecycle operations such as activate/deactivate records or cancel, schedule, start, pause, confirm, and complete jobs.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, defaultValue: 'job', options: { options: resources } }),
    operation: Property.StaticDropdown({ displayName: 'Operation', required: true, options: { options: lifecycleOperations } }),
    payload: Property.Json({ displayName: 'Payload', description: 'JSON body or lookup payload required by the selected operation.', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Lookup parameters such as id, num, name, or myId when the operation expects query parameters.', required: false }),
  },
  async run(context) {
    const { resource, operation, payload, queryParams } = context.propsValue as { resource: string; operation: string; payload?: unknown; queryParams?: JsonRecord }
    return synchroteamRequest(context.auth as unknown as SynchroteamAuth, `/${resource}/${operation}`, 'POST', parseJson(payload), queryParams)
  },
})

const getJobPhotosAction = createAction({
  name: 'get_job_photos',
  displayName: 'Get Job Photos',
  description: 'Retrieve photos for a Synchroteam job.',
  requireAuth: true,
  props: {
    parameterName: Property.ShortText({ displayName: 'Lookup Parameter Name', required: true, defaultValue: 'id' }),
    parameterValue: Property.ShortText({ displayName: 'Lookup Parameter Value', required: true }),
    getImageData: Property.Checkbox({ displayName: 'Include Image Data', required: false, defaultValue: false }),
  },
  async run(context) {
    const { parameterName, parameterValue, getImageData } = context.propsValue as { parameterName: string; parameterValue: string; getImageData?: boolean }
    return synchroteamRequest(context.auth as unknown as SynchroteamAuth, '/job/photos', 'GET', undefined, { [parameterName]: parameterValue, getImageData })
  },
})

function changedTrigger(name: string, displayName: string, resource: string) {
  return createTrigger({
    name,
    displayName,
    description: `Triggers when Synchroteam ${resource} records change after the previous poll.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { id: 123, _triggerEvent: name },
    async onEnable(context) {
      await context.store.put('lastPoll', new Date().toISOString().replace('T', ' ').slice(0, 19))
    },
    async onDisable(context) {
      await context.store.delete('lastPoll')
    },
    async run(context) {
      const lastPoll = (await context.store.get('lastPoll') as string | null) ?? '1970-01-01 00:00:00'
      const now = new Date().toISOString().replace('T', ' ').slice(0, 19)
      const result = await synchroteamRequest(context.auth as unknown as SynchroteamAuth, `/${resource}/list`, 'GET', undefined, { changedFrom: lastPoll, pageSize: 100 })
      await context.store.put('lastPoll', now)
      const records = Array.isArray(result?.data) ? result.data : []
      return records.map((record: JsonRecord) => ({ ...record, _triggerEvent: name }))
    },
  })
}

export const synchroteam = createPiece({
  displayName: 'Synchroteam',
  description: 'Field service operations API for customers, sites, jobs, technicians, invoices, quotations, parts, photos, and lifecycle status.',
  logoUrl: 'https://weavz.io/integrations/synchroteam.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Synchroteam API Key',
    description: 'Basic auth using your Synchroteam domain identifier and API key.',
    required: true,
    props: {
      domain: Property.ShortText({ displayName: 'Domain Identifier', description: 'For https://mycompany.synchroteam.com, enter mycompany.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listRecordsAction, getRecordAction, sendRecordAction, deleteRecordAction, jobLifecycleAction, getJobPhotosAction],
  triggers: [
    changedTrigger('customer_changed', 'Customer Changed', 'customer'),
    changedTrigger('job_changed', 'Job Changed', 'job'),
    changedTrigger('invoice_changed', 'Invoice Changed', 'invoice'),
  ],
})
