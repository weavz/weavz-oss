import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type HttpMethod = 'GET' | 'POST'
type JsonObject = Record<string, unknown>
type SafetyChainAuth = {
  environment: 'stage' | 'train' | 'production'
  tenant: string
  username: string
  password: string
}

const ORIGINS: Record<SafetyChainAuth['environment'], string> = {
  stage: 'https://integrations.stage.safetychain.com',
  train: 'https://integrations.train.safetychain.com',
  production: 'https://integrations.safetychain.com',
}

const RDE_ENDPOINTS = [
  { label: 'Get Records', value: '/clientapis/v2.0/getRecords' },
  { label: 'Get Record Fields', value: '/clientapis/v2.0/getRecordFields' },
  { label: 'Get Record Summary', value: '/clientapis/v2.0/getRecordSummary' },
  { label: 'Get Voided Records', value: '/clientapis/v2.0/getVoidedRecords' },
  { label: 'Get Forms', value: '/clientapis/v2.0/getForms' },
  { label: 'Get Forms By Resource', value: '/clientapis/v2.0/getFormsByResource' },
  { label: 'Get Resources', value: '/clientapis/v2.0/getResources' },
  { label: 'Get Resource Details', value: '/clientapis/v2.0/getResourceDetails' },
  { label: 'Get Locations', value: '/clientapis/v2.0/getLocations' },
  { label: 'Get Locations By Resource', value: '/clientapis/v2.0/getLocationsByResource' },
  { label: 'Get Verifications', value: '/clientapis/v2.0/getVerifications' },
  { label: 'Get Requirement Data', value: '/clientapis/v2.0/getRequirementData' },
  { label: 'Get Supplier Tasks Requirements', value: '/clientapis/v2.0/getSuppliersTasksRequirements' },
]

const RESOURCE_ENDPOINTS = [
  { label: 'Suppliers', value: 'suppliers' },
  { label: 'Customers', value: 'customers' },
  { label: 'Locations', value: 'locations' },
  { label: 'Equipment', value: 'equipment' },
  { label: 'Items', value: 'items' },
  { label: 'Resources', value: 'resources' },
  { label: 'Forms', value: 'forms' },
  { label: 'Lists', value: 'lists' },
  { label: 'Categories', value: 'categories' },
  { label: 'Attributes', value: 'attributes' },
]

function authProps(auth: unknown) {
  const props = customAuthProps<SafetyChainAuth>(auth, 'SafetyChain authentication')
  if (!ORIGINS[props.environment]) throw new Error('SafetyChain environment must be stage, train, or production.')
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(props.tenant)) throw new Error('SafetyChain tenant contains unsupported characters.')
  return props
}

function origin(auth: SafetyChainAuth) {
  return ORIGINS[auth.environment]
}

function queryString(query?: JsonObject) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function safetyChainToken(auth: SafetyChainAuth) {
  const body = new URLSearchParams()
  body.set('grant_type', 'password')
  body.set('username', auth.username)
  body.set('password', auth.password)
  body.set('acr_values', `tenant:${auth.tenant}`)
  const response = await fetch(`${origin(auth)}/clientapis/account/v1.0/connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`SafetyChain token error (${response.status}): ${JSON.stringify(data)}`)
  const token = (data as Record<string, unknown>).access_token
  if (typeof token !== 'string' || !token) throw new Error('SafetyChain token response did not include access_token.')
  return token
}

async function safetyChainRequest(authInput: unknown, path: string, method: HttpMethod = 'POST', body?: JsonObject, query?: JsonObject) {
  const auth = authProps(authInput)
  const token = await safetyChainToken(auth)
  const response = await fetch(`${origin(auth)}${path}${queryString(query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`SafetyChain API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function itemsFrom(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    for (const key of ['Records', 'records', 'data', 'items', 'results']) {
      if (Array.isArray(record[key])) return record[key] as unknown[]
    }
  }
  return []
}

const runRdeAction = createAction({
  name: 'run_record_data_extract',
  displayName: 'Run Record Data Extract',
  description: 'Run a SafetyChain Record Data Extract endpoint such as getRecords, getForms, resources, locations, or verifications.',
  requireAuth: true,
  props: {
    endpoint: Property.StaticDropdown({ displayName: 'Endpoint', required: true, options: { options: RDE_ENDPOINTS } }),
    body: Property.Json({ displayName: 'Request Body', required: false }),
  },
  async run(context) {
    const { endpoint, body } = context.propsValue as unknown as { endpoint: string; body?: JsonObject }
    return safetyChainRequest(context.auth, endpoint, 'POST', body ?? {})
  },
})

const listResourceRecordsAction = createAction({
  name: 'list_resource_management_records',
  displayName: 'List Resource Management Records',
  description: 'List SafetyChain resource management records such as suppliers, customers, locations, equipment, items, resources, forms, lists, categories, or attributes.',
  requireAuth: true,
  props: {
    resource: Property.StaticDropdown({ displayName: 'Resource', required: true, options: { options: RESOURCE_ENDPOINTS } }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { resource, query } = context.propsValue as unknown as { resource: string; query?: JsonObject }
    return safetyChainRequest(context.auth, `/clientapis/resourcemanagement/v1.0/${resource}`, 'GET', undefined, query)
  },
})

const submitProcessRequestAction = createAction({
  name: 'submit_process_request',
  displayName: 'Submit Process Request',
  description: 'Submit a SafetyChain integration process request such as SubmitRecord, AddUpdateResources, or GetBatchStatus.',
  requireAuth: true,
  props: {
    process: Property.StaticDropdown({
      displayName: 'Process',
      required: true,
      options: { options: [
        { label: 'Submit Record', value: 'SubmitRecord' },
        { label: 'Add Update Resources', value: 'AddUpdateResources' },
        { label: 'Get Batch Status', value: 'GetBatchStatus' },
        { label: 'Get Form Definition', value: 'GetFormDefinition' },
      ] },
    }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
  },
  async run(context) {
    const { process, body } = context.propsValue as unknown as { process: string; body: JsonObject }
    return safetyChainRequest(context.auth, `/api/integration/${process}`, 'POST', body)
  },
})

const newRecordsTrigger = createTrigger({
  name: 'new_or_updated_records',
  displayName: 'New or Updated Records',
  description: 'Poll SafetyChain getRecords for new or updated record headers.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'getRecords Body', description: 'Optional base getRecords body; date filters are not rewritten.', required: false }),
  },
  sampleData: { RecordId: 'record-id', ModifiedDate: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { body } = context.propsValue as unknown as { body?: JsonObject }
    const lastPoll = ((await context.store.get('lastPoll')) as string | undefined) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const data = await safetyChainRequest(context.auth, '/clientapis/v2.0/getRecords', 'POST', body ?? {})
    await context.store.put('lastPoll', now)
    return itemsFrom(data).filter((item) => {
      if (!item || typeof item !== 'object') return false
      const record = item as Record<string, unknown>
      const stamp = String(record.ModifiedDate ?? record.UpdatedDate ?? record.CreatedDate ?? record.modifiedDate ?? record.createdDate ?? '')
      return stamp ? new Date(stamp) > new Date(lastPoll) : false
    })
  },
})

export const safetychain = createPiece({
  displayName: 'SafetyChain',
  description: 'Food safety and quality workflows for record extracts, process records, resources, suppliers, and compliance data.',
  auth: PieceAuth.CustomAuth({
    displayName: 'SafetyChain Credentials',
    description: 'SafetyChain tenant username/password token credentials for a fixed SafetyChain integration environment.',
    required: true,
    props: {
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: { options: [
          { label: 'Production', value: 'production' },
          { label: 'Train', value: 'train' },
          { label: 'Stage', value: 'stage' },
        ] },
      }),
      tenant: Property.ShortText({ displayName: 'Tenant', required: true }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/safetychain.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  actions: [runRdeAction, listResourceRecordsAction, submitProcessRequestAction],
  triggers: [newRecordsTrigger],
})
