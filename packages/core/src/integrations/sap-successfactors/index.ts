import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type SuccessFactorsAuth = {
  odataBaseUrl?: string
  accessToken?: string
}

const MAX_TOP = 200

const ENTITIES = {
  user: 'User',
  person: 'PerPerson',
  employment: 'EmpEmployment',
  job: 'EmpJob',
  time_off: 'EmployeeTime',
} as const

type EntityKey = keyof typeof ENTITIES

// Official SAP SuccessFactors OData API v2 docs checked 2026-06-21:
// https://help.sap.com/docs/successfactors-platform/sap-successfactors-api-reference-guide-odata-v2/about-sap-successfactors-odata-apis-v2

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    result[key] = value
  }
  return result
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function getAuth(auth: unknown): { baseUrl: string; accessToken: string } {
  const props = customAuthProps<SuccessFactorsAuth>(auth, 'SAP SuccessFactors authentication')
  const normalized = normalizePublicHttpsServiceUrl(props.odataBaseUrl, 'SAP SuccessFactors OData base URL')
  const baseUrl = normalized.endsWith('/odata/v2') ? normalized : `${normalized.replace(/\/+$/, '')}/odata/v2`
  const accessToken = props.accessToken?.trim()
  if (!accessToken) throw new Error('SAP SuccessFactors bearer access token is required.')
  return { baseUrl, accessToken }
}

function entityName(entity: unknown): string {
  const key = String(entity ?? '').trim() as EntityKey
  const name = ENTITIES[key]
  if (!name) throw new Error('Unsupported SAP SuccessFactors entity.')
  return name
}

function customEntityName(value: unknown): string {
  const entity = String(value ?? '').trim()
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(entity)) throw new Error('SAP SuccessFactors entity must be an OData entity name.')
  return entity
}

function odataKey(value: unknown): string {
  const key = String(value ?? '').trim()
  if (!key || /[\/\\?#\0]/.test(key)) throw new Error('SAP SuccessFactors entity key is required.')
  return key.replace(/'/g, "''")
}

function boundedTop(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_TOP, Math.trunc(number)))
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const record = payload as JsonObject
  const error = record.error
  if (error && typeof error === 'object') {
    const message = (error as JsonObject).message
    if (typeof message === 'string' && message) return message
    if (message && typeof message === 'object' && typeof (message as JsonObject).value === 'string') return String((message as JsonObject).value)
  }
  const message = record.message ?? record.error_description
  if (typeof message === 'string' && message) return message
  return fallback
}

async function successFactorsRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const auth = getAuth(authInput)
  const method = options.method ?? 'GET'
  const url = new URL(`${auth.baseUrl}${path}`)
  url.searchParams.set('$format', 'json')
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`SAP SuccessFactors API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function confirmChange(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires HR data-change confirmation.`)
}

function listProps() {
  return {
    top: Property.Number({ displayName: 'Top', description: 'Maximum 200.', required: false, defaultValue: 100 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional OData $filter expression.', required: false }),
    select: Property.ShortText({ displayName: 'Select', description: 'Optional comma-separated fields.', required: false }),
    orderBy: Property.ShortText({ displayName: 'Order By', required: false }),
  }
}

function listEntityAction(name: string, displayName: string, description: string, entity: EntityKey) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: listProps(),
    async run(context) {
      const props = context.propsValue as JsonObject
      return successFactorsRequest(context.auth, `/${entityName(entity)}`, {
        query: cleanObject({
          '$top': boundedTop(props.top),
          '$skip': Math.max(0, Math.trunc(Number(props.skip ?? 0))),
          '$filter': props.filter,
          '$select': props.select,
          '$orderby': props.orderBy,
        }),
      })
    },
  })
}

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a SAP SuccessFactors User by exact userId.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    select: Property.ShortText({ displayName: 'Select', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return successFactorsRequest(context.auth, `/User('${odataKey(props.userId)}')`, {
      query: cleanObject({ '$select': props.select }),
    })
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get a SAP SuccessFactors PerPerson record by exact personIdExternal.',
  requireAuth: true,
  props: {
    personIdExternal: Property.ShortText({ displayName: 'Person ID External', required: true }),
    select: Property.ShortText({ displayName: 'Select', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return successFactorsRequest(context.auth, `/PerPerson('${odataKey(props.personIdExternal)}')`, {
      query: cleanObject({ '$select': props.select }),
    })
  },
})

const upsertRecordAction = createAction({
  name: 'upsert_record',
  displayName: 'Upsert Record',
  description: 'Upsert a SAP SuccessFactors OData v2 entity using the /upsert endpoint.',
  requireAuth: true,
  props: {
    entity: Property.ShortText({ displayName: 'Entity', description: 'OData entity name, for example EmployeeTime or EmpJob.', required: true }),
    record: Property.Json({ displayName: 'Record', required: true }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmUpsert: boolean }
    confirmChange(props.confirmUpsert, 'Upserting a SAP SuccessFactors record')
    return successFactorsRequest(context.auth, '/upsert', {
      method: 'POST',
      body: {
        __metadata: { uri: customEntityName(props.entity) },
        ...parseJsonObject(props.record, 'Record'),
      },
    })
  },
})

const upsertTimeOffAction = createAction({
  name: 'upsert_time_off',
  displayName: 'Upsert Time Off',
  description: 'Upsert a SAP SuccessFactors EmployeeTime record.',
  requireAuth: true,
  props: {
    timeOffRecord: Property.Json({ displayName: 'EmployeeTime Record', required: true }),
    confirmUpsert: Property.Checkbox({ displayName: 'Confirm Upsert Time Off', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmUpsert: boolean }
    confirmChange(props.confirmUpsert, 'Upserting SAP SuccessFactors time off')
    return successFactorsRequest(context.auth, '/upsert', {
      method: 'POST',
      body: {
        __metadata: { uri: 'EmployeeTime' },
        ...parseJsonObject(props.timeOffRecord, 'EmployeeTime Record'),
      },
    })
  },
})

const changedEntityTrigger = createTrigger({
  name: 'changed_entity_records',
  displayName: 'Changed Entity Records',
  description: 'Poll a SAP SuccessFactors OData entity for records changed since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    entity: Property.StaticDropdown({
      displayName: 'Entity',
      required: true,
      defaultValue: 'job',
      options: {
        options: [
          { label: 'Users', value: 'user' },
          { label: 'Persons', value: 'person' },
          { label: 'Employments', value: 'employment' },
          { label: 'Jobs', value: 'job' },
          { label: 'Time Off', value: 'time_off' },
        ],
      },
    }),
    timestampField: Property.ShortText({ displayName: 'Timestamp Field', required: true, defaultValue: 'lastModifiedDateTime' }),
    select: Property.ShortText({ displayName: 'Select', required: false }),
  },
  sampleData: {
    userId: 'employee001',
    lastModifiedDateTime: '2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { timestampField: string }
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const since = lastPoll || new Date(0).toISOString()
    await context.store.put('lastPoll', new Date().toISOString())
    const result = await successFactorsRequest(context.auth, `/${entityName(props.entity)}`, {
      query: cleanObject({
        '$top': 100,
        '$filter': `${props.timestampField} ge datetimeoffset'${since}'`,
        '$select': props.select,
      }),
    })
    const record = result && typeof result === 'object' ? result as JsonObject : {}
    const d = record.d && typeof record.d === 'object' ? record.d as JsonObject : {}
    if (Array.isArray(d.results)) return d.results
    if (Array.isArray(record.value)) return record.value
    return result ? [result] : []
  },
})

export const sapSuccessFactors = createPiece({
  displayName: 'SAP SuccessFactors',
  description: 'SAP SuccessFactors HCM OData users, persons, employment, jobs, and time off records.',
  logoUrl: 'https://weavz.io/integrations/sap-successfactors.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a SAP SuccessFactors OData v2 base URL and bearer token issued by your SAP tenant.',
    required: true,
    props: {
      odataBaseUrl: Property.ShortText({
        displayName: 'OData Base URL',
        description: 'Public HTTPS OData v2 URL, for example https://api4.successfactors.com/odata/v2.',
        required: true,
      }),
      accessToken: PieceAuth.SecretText({ displayName: 'Bearer Access Token', required: true }),
    },
    validate: async ({ auth }) => {
      try {
        await successFactorsRequest(auth, '/User', { query: { '$top': 1 } })
        return { valid: true }
      } catch (error) {
        return { valid: false, error: error instanceof Error ? error.message : 'SAP SuccessFactors authentication failed.' }
      }
    },
  }),
  actions: [
    listEntityAction('list_users', 'List Users', 'List SAP SuccessFactors User records.', 'user'),
    getUserAction,
    listEntityAction('list_persons', 'List Persons', 'List SAP SuccessFactors PerPerson records.', 'person'),
    getPersonAction,
    listEntityAction('list_employments', 'List Employments', 'List SAP SuccessFactors EmpEmployment records.', 'employment'),
    listEntityAction('list_jobs', 'List Jobs', 'List SAP SuccessFactors EmpJob records.', 'job'),
    listEntityAction('list_time_off', 'List Time Off', 'List SAP SuccessFactors EmployeeTime records.', 'time_off'),
    upsertTimeOffAction,
    upsertRecordAction,
  ],
  triggers: [changedEntityTrigger],
})
