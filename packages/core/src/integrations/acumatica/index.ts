import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type AcumaticaAuth = {
  instanceUrl?: string
  endpointName?: string
  endpointVersion?: string
  username?: string
  password?: string
  tenant?: string
  branch?: string
  locale?: string
}

const MAX_TOP = 500

// Official Acumatica contract-based REST docs checked 2026-06-21:
// https://help.acumatica.com/(W(4))/Help?ScreenId=ShowWiki&pageid=735fad82-9cf3-4a2c-8538-1c8344aba844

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

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Acumatica ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedTop(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 100
  return Math.max(1, Math.min(MAX_TOP, Math.trunc(number)))
}

function cookieHeader(setCookie: string | null): string {
  if (!setCookie) throw new Error('Acumatica login did not return a session cookie.')
  return setCookie
    .split(/,(?=\s*[^;,\s]+=)/)
    .map(part => part.trim().split(';')[0])
    .filter(Boolean)
    .join('; ')
}

function getAuth(auth: unknown): Required<Pick<AcumaticaAuth, 'instanceUrl' | 'endpointName' | 'endpointVersion' | 'username' | 'password'>> & AcumaticaAuth {
  const props = customAuthProps<AcumaticaAuth>(auth, 'Acumatica authentication')
  const instanceUrl = normalizePublicHttpsServiceUrl(props.instanceUrl, 'Acumatica instance URL')
  const endpointName = String(props.endpointName || 'Default').trim()
  const endpointVersion = String(props.endpointVersion || '25.200.001').trim()
  const username = props.username?.trim()
  const password = props.password
  if (!username || !password) throw new Error('Acumatica username and password are required.')
  return { ...props, instanceUrl, endpointName, endpointVersion, username, password }
}

function entityBaseUrl(auth: ReturnType<typeof getAuth>): string {
  return `${auth.instanceUrl}/entity/${encodeSegment(auth.endpointName, 'endpoint name')}/${encodeSegment(auth.endpointVersion, 'endpoint version')}`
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
  const message = record.message ?? record.exceptionMessage ?? record.error
  if (typeof message === 'string' && message) return message
  return fallback
}

async function login(auth: ReturnType<typeof getAuth>): Promise<string> {
  const response = await fetch(`${auth.instanceUrl}/entity/auth/login`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(cleanObject({
      name: auth.username,
      password: auth.password,
      tenant: auth.tenant,
      branch: auth.branch,
      locale: auth.locale,
    })),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Acumatica login error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return cookieHeader(response.headers.get('set-cookie'))
}

async function logout(auth: ReturnType<typeof getAuth>, cookie: string): Promise<void> {
  try {
    await fetch(`${auth.instanceUrl}/entity/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    })
  } catch {
    // Best-effort session cleanup.
  }
}

async function acumaticaRequest(originalAuth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const auth = getAuth(originalAuth)
  const cookie = await login(auth)
  try {
    const url = new URL(`${entityBaseUrl(auth)}${path}`)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (hasValue(value)) url.searchParams.set(key, String(value))
    }
    const method = options.method ?? 'GET'
    const response = await fetch(url.toString(), {
      method,
      headers: {
        Accept: 'application/json',
        Cookie: cookie,
        ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
    })
    const parsed = await parseResponse(response)
    if (!response.ok) throw new Error(`Acumatica API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
    return parsed
  } finally {
    await logout(auth, cookie)
  }
}

function confirmChange(value: unknown, action: string) {
  if (value !== true) throw new Error(`${action} requires ERP data-change confirmation.`)
}

function entityDropdown() {
  return Property.StaticDropdown({
    displayName: 'Entity',
    required: true,
    options: {
      options: [
        { label: 'Customers', value: 'Customer' },
        { label: 'Vendors', value: 'Vendor' },
        { label: 'Sales Invoices', value: 'SalesInvoice' },
        { label: 'Bills', value: 'Bill' },
        { label: 'Payments', value: 'Payment' },
        { label: 'Accounts', value: 'Account' },
        { label: 'Employees', value: 'Employee' },
        { label: 'Time Activities', value: 'TimeActivity' },
      ],
    },
  })
}

function listAction(name: string, displayName: string, description: string, entity: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      top: Property.Number({ displayName: 'Top', description: 'Maximum 500.', required: false, defaultValue: 100 }),
      skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
      filter: Property.ShortText({ displayName: 'Filter', description: 'Optional OData $filter expression.', required: false }),
      select: Property.ShortText({ displayName: 'Select', description: 'Optional comma-separated fields.', required: false }),
      expand: Property.ShortText({ displayName: 'Expand', description: 'Optional comma-separated expansions.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return acumaticaRequest(context.auth, `/${encodeSegment(entity, 'entity')}`, {
        query: cleanObject({
          '$top': boundedTop(props.top),
          '$skip': Math.max(0, Math.trunc(Number(props.skip ?? 0))),
          '$filter': props.filter,
          '$select': props.select,
          '$expand': props.expand,
        }),
      })
    },
  })
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List records from an Acumatica contract REST entity with bounded pagination.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    top: Property.Number({ displayName: 'Top', description: 'Maximum 500.', required: false, defaultValue: 100 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional OData $filter expression.', required: false }),
    select: Property.ShortText({ displayName: 'Select', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return acumaticaRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}`, {
      query: cleanObject({
        '$top': boundedTop(props.top),
        '$skip': Math.max(0, Math.trunc(Number(props.skip ?? 0))),
        '$filter': props.filter,
        '$select': props.select,
        '$expand': props.expand,
      }),
    })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get an Acumatica record by entity and exact key.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    key: Property.ShortText({ displayName: 'Record Key', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return acumaticaRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}/${encodeSegment(props.key, 'record key')}`, {
      query: cleanObject({ '$expand': props.expand }),
    })
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create an Acumatica record through the configured endpoint contract.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    record: Property.Json({ displayName: 'Record', required: true }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmCreate: boolean }
    confirmChange(props.confirmCreate, 'Creating an Acumatica record')
    return acumaticaRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}`, {
      method: 'PUT',
      body: parseJsonObject(props.record, 'Record'),
    })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update an Acumatica record by entity and exact key.',
  requireAuth: true,
  props: {
    entity: entityDropdown(),
    key: Property.ShortText({ displayName: 'Record Key', required: true }),
    record: Property.Json({ displayName: 'Record Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Record', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { confirmUpdate: boolean }
    confirmChange(props.confirmUpdate, 'Updating an Acumatica record')
    return acumaticaRequest(context.auth, `/${encodeSegment(props.entity, 'entity')}/${encodeSegment(props.key, 'record key')}`, {
      method: 'PUT',
      body: parseJsonObject(props.record, 'Record Fields'),
    })
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Acumatica webhook or push-notification payloads at the generated webhook URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    entity: 'Customer',
    id: '000001',
    event: 'RecordChanged',
  },
  async onEnable() {
    return undefined
  },
  async onDisable() {
    return undefined
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const acumatica = createPiece({
  displayName: 'Acumatica',
  description: 'Acumatica ERP customers, vendors, invoices, bills, payments, accounts, employees, and time activity records.',
  logoUrl: 'https://weavz.io/integrations/acumatica.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Connect to an Acumatica ERP instance with contract REST credentials.',
    required: true,
    props: {
      instanceUrl: Property.ShortText({ displayName: 'Instance URL', description: 'Public HTTPS base URL for your Acumatica instance.', required: true }),
      endpointName: Property.ShortText({ displayName: 'Endpoint Name', required: true, defaultValue: 'Default' }),
      endpointVersion: Property.ShortText({ displayName: 'Endpoint Version', required: true, defaultValue: '25.200.001' }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
      tenant: Property.ShortText({ displayName: 'Tenant', required: false }),
      branch: Property.ShortText({ displayName: 'Branch', required: false }),
      locale: Property.ShortText({ displayName: 'Locale', required: false }),
    },
    validate: async ({ auth }) => {
      try {
        const normalized = getAuth(auth)
        const cookie = await login(normalized)
        await logout(normalized, cookie)
        return { valid: true }
      } catch (error) {
        return { valid: false, error: error instanceof Error ? error.message : 'Acumatica authentication failed.' }
      }
    },
  }),
  actions: [
    listAction('list_customers', 'List Customers', 'List Acumatica Customer records.', 'Customer'),
    listAction('list_vendors', 'List Vendors', 'List Acumatica Vendor records.', 'Vendor'),
    listAction('list_invoices', 'List Invoices', 'List Acumatica SalesInvoice records.', 'SalesInvoice'),
    listAction('list_bills', 'List Bills', 'List Acumatica Bill records.', 'Bill'),
    listAction('list_payments', 'List Payments', 'List Acumatica Payment records.', 'Payment'),
    listAction('list_accounts', 'List Accounts', 'List Acumatica Account records.', 'Account'),
    listAction('list_employees', 'List Employees', 'List Acumatica Employee records.', 'Employee'),
    listRecordsAction,
    getRecordAction,
    createRecordAction,
    updateRecordAction,
  ],
  triggers: [webhookEventTrigger],
})
