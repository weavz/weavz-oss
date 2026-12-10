import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type DispatchAuth = { access_token?: string }
type JsonRecord = Record<string, unknown>

const hosts: Record<'api' | 'connect' | 'files', string> = {
  api: 'https://api.dispatch.me',
  connect: 'https://connect.dispatch.me',
  files: 'https://files-api.dispatch.me',
}

const dispatchAuth = PieceAuth.OAuth2({
  displayName: 'Dispatch OAuth2',
  description: 'Use a Dispatch client-credentials OAuth app configured in Weavz custom OAuth apps.',
  required: true,
  authUrl: 'https://api.dispatch.me/oauth/authorize',
  tokenUrl: 'https://api.dispatch.me/oauth/token',
  scope: [],
})
;(dispatchAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(dispatchAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function parseJson(value: unknown): JsonRecord | JsonRecord[] | undefined {
  if (!value) return undefined
  return typeof value === 'string' ? JSON.parse(value) as JsonRecord | JsonRecord[] : value as JsonRecord | JsonRecord[]
}

function addParams(url: URL, params?: JsonRecord) {
  if (!params) return
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

async function dispatchRequest(auth: DispatchAuth, host: 'api' | 'connect' | 'files', path: string, method = 'GET', body?: unknown, query?: JsonRecord) {
  const url = new URL(`${hosts[host]}${path}`)
  addParams(url, query)
  if (!auth.access_token) throw new Error('Dispatch OAuth access token is required.')
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${auth.access_token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const contentType = response.headers.get('content-type') ?? ''
  const data = text && contentType.includes('application/json') ? JSON.parse(text) : text
  if (!response.ok) throw new Error(`Dispatch API error (${response.status}): ${text}`)
  return data
}

const sendRecordAction = createAction({
  name: 'send_record',
  displayName: 'Send Record',
  description: 'Send a Dispatch Connect inbound record such as a job, customer, location, appointment, invoice, or technician payload.',
  requireAuth: true,
  props: {
    recordType: Property.ShortText({ displayName: 'Record Type', description: 'Provider record_type value for the envelope header.', required: true, defaultValue: 'job' }),
    version: Property.ShortText({ displayName: 'Version', required: false, defaultValue: '1.0' }),
    record: Property.Json({ displayName: 'Record Payload', required: true }),
  },
  async run(context) {
    const { recordType, version, record } = context.propsValue as { recordType: string; version?: string; record: unknown }
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'connect', '/agent/in', 'POST', {
      header: { record_type: recordType, version: version ?? '1.0' },
      record: parseJson(record) ?? {},
    })
  },
})

const sendBatchAction = createAction({
  name: 'send_batch',
  displayName: 'Send Batch',
  description: 'Send a batch of Dispatch Connect inbound records to create or update jobs, customers, appointments, invoices, or technician data.',
  requireAuth: true,
  props: {
    records: Property.Json({ displayName: 'Records', description: 'Array of Dispatch Connect record envelopes.', required: true }),
  },
  async run(context) {
    const { records } = context.propsValue as { records: unknown }
    const parsed = parseJson(records)
    if (!Array.isArray(parsed)) throw new Error('Records must be a JSON array')
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'connect', '/agent/in', 'POST', parsed)
  },
})

const cancelJobAction = createAction({
  name: 'cancel_job',
  displayName: 'Cancel Job',
  description: 'Send a Dispatch Connect cancellation/outbound lifecycle payload for a job.',
  requireAuth: true,
  props: {
    payload: Property.Json({ displayName: 'Cancellation Payload', required: true }),
  },
  async run(context) {
    const { payload } = context.propsValue as { payload: unknown }
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'connect', '/agent/out', 'POST', parseJson(payload) ?? {})
  },
})

const availabilitySlotsAction = createAction({
  name: 'get_availability_slots',
  displayName: 'Get Availability Slots',
  description: 'Retrieve Dispatch availability slots for scheduling and dispatch workflows.',
  requireAuth: true,
  props: {
    queryParams: Property.Object({ displayName: 'Query Parameters', description: 'Provider-supported availability filters such as service, location, date range, or organization.', required: false }),
  },
  async run(context) {
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'api', '/v1/availability/slots', 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
  },
})

const availabilityScheduleAction = createAction({
  name: 'get_availability_schedule',
  displayName: 'Get Availability Schedule',
  description: 'Retrieve Dispatch availability schedule windows.',
  requireAuth: true,
  props: {
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'api', '/v1/availability/schedule', 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
  },
})

const searchContractorsAction = createAction({
  name: 'match_technicians',
  displayName: 'Match Technicians',
  description: 'Search Dispatch contractors/technicians by provider-supported filters.',
  requireAuth: true,
  props: {
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'api', '/v3/search/contractors', 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
  },
})

const searchOrganizationsAction = createAction({
  name: 'match_organizations',
  displayName: 'Match Organizations',
  description: 'Search Dispatch organizations by provider-supported filters.',
  requireAuth: true,
  props: {
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'api', '/v3/search/oms', 'GET', undefined, context.propsValue.queryParams as JsonRecord | undefined)
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Retrieve a Dispatch file export by file token and format.',
  requireAuth: true,
  props: {
    fileToken: Property.ShortText({ displayName: 'File Token', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: true,
      options: { options: [{ label: 'JSON', value: 'json' }, { label: 'CSV', value: 'csv' }, { label: 'PDF', value: 'pdf' }] },
    }),
  },
  async run(context) {
    const { fileToken, format } = context.propsValue as { fileToken: string; format: string }
    return dispatchRequest(context.auth as unknown as DispatchAuth, 'files', `/v1/datafiles/${encodeURIComponent(fileToken)}/${encodeURIComponent(format)}`)
  },
})

const outboundEventWebhook = createTrigger({
  name: 'outbound_event_webhook',
  displayName: 'Outbound Event Webhook',
  description: 'Receives Dispatch Connect outbound events for job, customer, appointment, invoice, payment, technician, or document changes.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    header: { record_type: 'job', version: '1.0' },
    record: { id: 'job_123', status: 'completed' },
  },
  async onEnable() {
    return
  },
  async onDisable() {
    return
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const dispatch = createPiece({
  displayName: 'Dispatch',
  description: 'Dispatch Connect and availability APIs for field-service jobs, customers, scheduling, technicians, files, and outbound events.',
  logoUrl: 'https://weavz.io/integrations/dispatch.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: dispatchAuth,
  actions: [sendRecordAction, sendBatchAction, cancelJobAction, availabilitySlotsAction, availabilityScheduleAction, searchContractorsAction, searchOrganizationsAction, getFileAction],
  triggers: [outboundEventWebhook],
})
