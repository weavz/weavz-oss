import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type DataverseAuthProps = {
  cloud?: string
  hostUrl?: string
  tenantId?: string
}

type DataverseAuthValue = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: DataverseAuthProps
  hostUrl?: string
}

type DataverseRequestOptions = {
  method?: string
  query?: JsonObject
  headers?: JsonObject
  body?: unknown
}

type DataverseLabel = {
  UserLocalizedLabel?: { Label?: string }
  LocalizedLabels?: Array<{ Label?: string }>
}

type DataverseTable = {
  LogicalName?: string
  SchemaName?: string
  EntitySetName?: string
  DisplayName?: DataverseLabel
  PrimaryIdAttribute?: string
  PrimaryNameAttribute?: string
  ChangeTrackingEnabled?: boolean
  IsCustomEntity?: boolean
  IsPrivate?: boolean
  IsIntersect?: boolean
}

type DataverseListResponse<T> = {
  value?: T[]
  [key: string]: unknown
}

const API_ROOT = '/api/data/v9.2'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'] as const
const MICROSOFT_CLOUDS = [
  { label: 'Commercial (Global)', value: 'login.microsoftonline.com' },
  { label: 'US Government (GCC High / DoD)', value: 'login.microsoftonline.us' },
] as const
const UPSERT_MODES = ['allow_create_or_update', 'prevent_create', 'prevent_update'] as const
const ENTITY_DEFINITION_SELECT = [
  'LogicalName',
  'SchemaName',
  'EntitySetName',
  'DisplayName',
  'PrimaryIdAttribute',
  'PrimaryNameAttribute',
  'ChangeTrackingEnabled',
  'IsCustomEntity',
  'IsPrivate',
  'IsIntersect',
].join(',')

const authDescription = `
Connect a Microsoft Dataverse environment. The environment URL should be the HTTPS organization host only, for example https://contoso.api.crm.dynamics.com.

Your Microsoft Entra app registration needs the Dynamics CRM delegated permission that allows access to Dynamics 365 as signed-in organization users.
`

export const microsoftDynamicsCrmAuth = PieceAuth.OAuth2({
  displayName: 'Microsoft Dataverse OAuth2',
  description: authDescription,
  props: {
    cloud: Property.StaticDropdown({
      displayName: 'Cloud Environment',
      description: 'Select the Microsoft cloud for OAuth sign-in.',
      required: true,
      defaultValue: 'login.microsoftonline.com',
      options: {
        disabled: false,
        options: [...MICROSOFT_CLOUDS],
      },
    }),
    hostUrl: Property.ShortText({
      displayName: 'Dataverse Environment URL',
      description: 'Dataverse HTTPS host only, without /api/data, path, query, or trailing slash. Example: https://contoso.api.crm.dynamics.com',
      required: true,
    }),
    tenantId: Property.ShortText({
      displayName: 'Tenant ID',
      description: 'Microsoft Entra tenant ID, tenant domain, or common for multitenant sign-in.',
      defaultValue: 'common',
      required: true,
    }),
  },
  required: true,
  scope: ['{hostUrl}/.default', 'openid', 'email', 'profile', 'offline_access'],
  prompt: 'omit',
  authUrl: 'https://{cloud}/{tenantId}/oauth2/v2.0/authorize',
  tokenUrl: 'https://{cloud}/{tenantId}/oauth2/v2.0/token',
})

export const dynamicsCRMAuth = microsoftDynamicsCrmAuth

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  return undefined
}

function parseJsonObject(value: unknown, name: string, required: boolean): JsonObject | undefined {
  if (!hasValue(value)) {
    if (required) throw new Error(`${name} is required.`)
    return undefined
  }

  const parsed = typeof value === 'string' ? parseJson(value, name) : value
  const object = objectValue(parsed)
  if (!object) throw new Error(`${name} must be a JSON object.`)
  return object
}

function parseJson(value: string, name: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${name} must be valid JSON.`)
  }
}

function parseJsonValue(value: unknown, name: string): unknown {
  if (!hasValue(value)) return undefined
  return typeof value === 'string' ? parseJson(value, name) : value
}

function localizedLabel(label?: DataverseLabel): string | undefined {
  return label?.UserLocalizedLabel?.Label ?? label?.LocalizedLabels?.find(entry => entry.Label)?.Label
}

function getAuth(auth: unknown): { token: string; hostUrl: string } {
  if (typeof auth === 'string') {
    throw new Error('Microsoft Dataverse OAuth connection metadata is missing the environment URL.')
  }

  const value = auth as DataverseAuthValue | undefined
  const token = value?.access_token ?? value?.accessToken ?? value?.secret_text
  if (!token) throw new Error('Microsoft Dataverse OAuth access token is missing.')

  const hostUrl = value?.props?.hostUrl ?? value?.hostUrl
  return {
    token,
    hostUrl: normalizeHostUrl(hostUrl),
  }
}

function normalizeHostUrl(raw: unknown): string {
  const text = String(raw ?? '').trim().replace(/\/+$/, '')
  if (!text) throw new Error('Dataverse environment URL is required.')

  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('Dataverse environment URL must be a valid HTTPS URL.')
  }

  if (url.protocol !== 'https:') throw new Error('Dataverse environment URL must use HTTPS.')
  if (url.username || url.password) throw new Error('Dataverse environment URL must not include credentials.')
  if (url.pathname && url.pathname !== '/') throw new Error('Dataverse environment URL must not include a path.')
  if (url.search || url.hash) throw new Error('Dataverse environment URL must not include query parameters or a fragment.')
  if (!/^[a-z0-9-]+(?:\.api)?\.(?:crm\d*\.dynamics\.com|crm\.microsoftdynamics\.us|crm\.appsplatform\.us)$/i.test(url.hostname)) {
    throw new Error('Dataverse environment URL must be a supported Dataverse host such as contoso.api.crm.dynamics.com.')
  }

  return url.origin
}

function normalizeDataversePath(path: string): string {
  const raw = String(path ?? '').trim()
  if (!raw) throw new Error('Dataverse API path is required.')
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) {
    throw new Error('Dataverse API path must be relative to the configured environment.')
  }
  if (raw.includes('\\')) throw new Error('Dataverse API path must use forward slashes.')
  if (raw.includes('#')) throw new Error('Dataverse API path must not include a URL fragment.')
  if (/(^|\/)(\.{1,2})(\/|$)|%2e/i.test(raw)) {
    throw new Error('Dataverse API path must not include dot segments.')
  }

  const withoutRoot = raw.replace(/^\/?api\/data\/v9\.2(?=\/|\?|$)/i, '')
  if (!withoutRoot) return '/'
  return withoutRoot.startsWith('/') ? withoutRoot : `/${withoutRoot}`
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
}

function safeCustomHeaders(headers?: JsonObject): Record<string, string> {
  const blocked = new Set([
    'accept',
    'authorization',
    'connection',
    'content-length',
    'content-type',
    'cookie',
    'host',
    'keep-alive',
    'odata-maxversion',
    'odata-version',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
  ])
  const result: Record<string, string> = {}

  for (const [rawKey, value] of Object.entries(headers ?? {})) {
    if (!hasValue(value)) continue
    const key = rawKey.trim()
    const lower = key.toLowerCase()
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key)) throw new Error(`Invalid HTTP header name: ${rawKey}`)
    if (blocked.has(lower) || lower.startsWith('sec-') || lower.startsWith('proxy-')) {
      throw new Error(`Custom header ${key} is not allowed for Dataverse API calls.`)
    }
    result[key] = typeof value === 'object' ? JSON.stringify(value) : String(value)
  }

  return result
}

function dataverseErrorMessage(payload: unknown): string | undefined {
  const object = objectValue(payload)
  const error = object?.error
  if (typeof error === 'string') return error
  const errorObject = objectValue(error)
  if (!errorObject) return undefined

  const code = typeof errorObject.code === 'string' ? errorObject.code : undefined
  const message = typeof errorObject.message === 'string' ? errorObject.message : undefined
  const inner = objectValue(errorObject.innererror)
  const innerMessage = typeof inner?.message === 'string' ? inner.message : undefined
  const details = Array.isArray(errorObject.details)
    ? errorObject.details.map(detail => objectValue(detail)?.message).filter((detail): detail is string => typeof detail === 'string')
    : []

  return [code, message, innerMessage, ...details].filter(Boolean).join(': ') || undefined
}

async function parseDataverseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) {
    const entityId = response.headers.get('odata-entityid')
    return {
      success: true,
      status: response.status,
      ...(entityId ? { '@odata.entityId': entityId } : {}),
    }
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || /^[\[{]/.test(text.trim())) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }

  return text
}

async function dataverseRequest(auth: unknown, path: string, options: DataverseRequestOptions = {}): Promise<unknown> {
  const { token, hostUrl } = getAuth(auth)
  const method = String(options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined
  if (hasBody && ['GET', 'HEAD'].includes(method)) throw new Error(`${method} requests cannot include a body.`)

  const url = new URL(`${hostUrl}${API_ROOT}${normalizeDataversePath(path)}`)
  appendQuery(url, options.query)

  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'OData-MaxVersion': '4.0',
      'OData-Version': '4.0',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...safeCustomHeaders(options.headers),
    },
    ...(hasBody ? { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) } : {}),
  })

  const payload = await parseDataverseResponse(response)
  if (response.ok) return payload

  const retryAfter = response.headers.get('retry-after')
  const retryMessage = response.status === 429 && retryAfter ? ` Retry after: ${retryAfter}.` : ''
  const message = dataverseErrorMessage(payload) ?? (typeof payload === 'string' ? payload : JSON.stringify(payload))
  throw new Error(`Microsoft Dataverse API error (${response.status}): ${message || response.statusText}.${retryMessage}`)
}

function unwrapDynamicUrl(value: unknown): string {
  if (typeof value === 'string') return value
  const object = objectValue(value)
  if (typeof object?.url === 'string') return object.url
  throw new Error('URL is required.')
}

function customDataverseUrl(hostUrl: string, rawUrl: string, queryParams?: JsonObject): URL {
  const baseUrl = `${hostUrl}${API_ROOT}`
  let url: URL

  if (/^https?:\/\//i.test(rawUrl)) {
    url = new URL(rawUrl)
    if (url.origin !== new URL(hostUrl).origin) {
      throw new Error('Dataverse custom API calls must stay on the configured Dataverse environment.')
    }
    const normalizedApiRoot = `${API_ROOT}/`
    if (url.pathname !== API_ROOT && !url.pathname.startsWith(normalizedApiRoot)) {
      throw new Error('Dataverse custom API calls must stay under /api/data/v9.2.')
    }
    normalizeDataversePath(`${url.pathname}${url.search}`)
  } else {
    url = new URL(`${baseUrl}${normalizeDataversePath(rawUrl)}`)
  }

  appendQuery(url, queryParams)
  return url
}

async function fetchWithScopedRedirects(
  url: URL,
  init: RequestInit,
  allowedOrigin: string,
  followRedirects: boolean,
  remaining = 5,
): Promise<Response> {
  const response = await fetch(url.toString(), { ...init, redirect: 'manual' })
  if (!followRedirects || ![301, 302, 303, 307, 308].includes(response.status)) return response
  if (remaining <= 0) throw new Error('Too many Dataverse redirects.')

  const location = response.headers.get('location')
  if (!location) return response
  const nextUrl = new URL(location, url)
  if (nextUrl.origin !== allowedOrigin) {
    throw new Error('Dataverse redirect left the configured environment.')
  }

  const nextInit = { ...init }
  if (response.status === 303) {
    nextInit.method = 'GET'
    delete nextInit.body
  }
  return fetchWithScopedRedirects(nextUrl, nextInit, allowedOrigin, followRedirects, remaining - 1)
}

function bodyFields(bodyType: string): Record<string, any> {
  const fields: Record<string, any> = {}
  if (bodyType === 'json') {
    fields.data = Property.Json({ displayName: 'JSON Body', required: true })
  } else if (bodyType === 'raw') {
    fields.data = Property.LongText({ displayName: 'Raw Body', required: true })
  } else if (bodyType === 'form_data') {
    fields.data = Property.Array({
      displayName: 'Form Data',
      required: true,
      properties: {
        fieldName: Property.ShortText({ displayName: 'Field Name', required: true }),
        fieldType: Property.StaticDropdown({
          displayName: 'Field Type',
          required: true,
          options: {
            disabled: false,
            options: [
              { label: 'Text', value: 'text' },
              { label: 'File', value: 'file' },
            ],
          },
        }),
        textFieldValue: Property.LongText({ displayName: 'Text Field Value', required: false }),
        fileFieldValue: Property.File({ displayName: 'File Field Value', required: false }),
      },
    })
  }
  return fields
}

async function fileBlobFromValue(file: unknown): Promise<{ blob: Blob; filename: string }> {
  const resolved = await resolveFileInput(file)
  return {
    blob: new Blob([resolved.bytes], { type: resolved.mimeType }),
    filename: resolved.filename || 'file',
  }
}

async function makeCustomBody(bodyType: string, body: unknown, headers: Record<string, string>): Promise<BodyInit | undefined> {
  const normalized = String(bodyType || 'none')
  if (normalized === 'none') return undefined
  const bodyObject = objectValue(body)
  const data = bodyObject && 'data' in bodyObject ? bodyObject.data : body

  if (normalized === 'json') {
    headers['Content-Type'] = 'application/json'
    return JSON.stringify(data ?? {})
  }
  if (normalized === 'raw') {
    return typeof data === 'string' ? data : JSON.stringify(data ?? '')
  }
  if (normalized === 'form_data') {
    const form = new FormData()
    for (const field of Array.isArray(data) ? data : []) {
      const object = objectValue(field)
      if (!object) continue
      const fieldName = typeof object.fieldName === 'string' ? object.fieldName : ''
      if (!fieldName) continue
      if (object.fieldType === 'file') {
        const { blob, filename } = await fileBlobFromValue(object.fileFieldValue)
        form.append(fieldName, blob, filename)
      } else {
        form.append(fieldName, object.textFieldValue === undefined || object.textFieldValue === null ? '' : String(object.textFieldValue))
      }
    }
    return form
  }

  throw new Error(`Unsupported body type: ${normalized}`)
}

function contentTypeExtension(contentType: string | null): string {
  const normalized = (contentType || '').split(';')[0].trim().toLowerCase()
  if (normalized === 'application/pdf') return 'pdf'
  if (normalized === 'application/zip') return 'zip'
  if (normalized === 'application/json') return 'json'
  if (normalized === 'text/plain') return 'txt'
  if (normalized.includes('xml')) return 'xml'
  return 'bin'
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function normalizeEntitySetName(value: unknown, name = 'Entity Set Name'): string {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error(`${name} is required.`)
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(raw)) {
    throw new Error(`${name} must be a Dataverse EntitySetName such as accounts or contacts.`)
  }
  return raw
}

function normalizeLogicalName(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error('Logical Name is required.')
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(raw)) throw new Error('Logical Name must be a Dataverse table logical name.')
  return raw
}

function normalizeGuid(value: unknown, name: string): string {
  const raw = String(value ?? '').trim().replace(/[{}]/g, '')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw)) {
    throw new Error(`${name} must be a Dataverse GUID.`)
  }
  return raw.toLowerCase()
}

function normalizeKeyPredicate(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error('Key Predicate is required.')
  if (raw.startsWith('(') || raw.endsWith(')')) throw new Error('Key Predicate should not include wrapping parentheses.')
  if (/[/?#\\]/.test(raw)) throw new Error('Key Predicate must not include path, query, or fragment characters.')
  if (raw.length > 900) throw new Error('Key Predicate is too long.')
  return raw
}

function recordPath(entitySetName: unknown, recordId: unknown): string {
  return `/${normalizeEntitySetName(entitySetName)}(${normalizeGuid(recordId, 'Record ID')})`
}

function upsertPath(entitySetName: unknown, keyPredicate: unknown): string {
  return `/${normalizeEntitySetName(entitySetName)}(${normalizeKeyPredicate(keyPredicate)})`
}

function selectValue(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  return String(value).split(',').map(part => part.trim()).filter(Boolean).join(',') || undefined
}

function textValue(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  const text = String(value).trim()
  return text || undefined
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(hasValue(value) ? value : fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function optionalClampNumber(value: unknown, min: number, max: number): number | undefined {
  if (!hasValue(value)) return undefined
  return clampNumber(value, min, min, max)
}

function preferHeader(options: {
  includeFormattedValues?: boolean
  maxPageSize?: unknown
  returnRepresentation?: boolean
}): string | undefined {
  const preferences: string[] = []
  if (options.includeFormattedValues) {
    preferences.push('odata.include-annotations="OData.Community.Display.V1.FormattedValue"')
  }
  const pageSize = optionalClampNumber(options.maxPageSize, 1, 1000)
  if (pageSize) preferences.push(`odata.maxpagesize=${pageSize}`)
  if (options.returnRepresentation) preferences.push('return=representation')
  return preferences.length > 0 ? preferences.join(', ') : undefined
}

function mutationHeaders(props: JsonObject, defaults: JsonObject = {}): JsonObject {
  return {
    ...defaults,
    Prefer: preferHeader({
      returnRepresentation: props.returnRepresentation === true,
    }),
    ...(props.suppressDuplicateDetection === false ? { 'MSCRM.SuppressDuplicateDetection': 'false' } : {}),
  }
}

function queryForRepresentation(props: JsonObject): JsonObject | undefined {
  const select = selectValue(props.select)
  return props.returnRepresentation === true && select ? { '$select': select } : undefined
}

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

async function listDataverseTables(auth: unknown): Promise<DataverseTable[]> {
  const response = await dataverseRequest(auth, '/EntityDefinitions', {
    query: { '$select': ENTITY_DEFINITION_SELECT },
  }) as DataverseListResponse<DataverseTable>
  return (response.value ?? []).filter(table => hasValue(table.EntitySetName))
}

function tableOption(table: DataverseTable): { label: string; value: string } | undefined {
  if (!table.EntitySetName) return undefined
  const label = localizedLabel(table.DisplayName) ?? table.SchemaName ?? table.LogicalName ?? table.EntitySetName
  return {
    label: `${label} (${table.EntitySetName})`,
    value: table.EntitySetName,
  }
}

function logicalNameOption(table: DataverseTable): { label: string; value: string } | undefined {
  if (!table.LogicalName) return undefined
  const label = localizedLabel(table.DisplayName) ?? table.SchemaName ?? table.LogicalName
  const suffix = table.EntitySetName ? `, ${table.EntitySetName}` : ''
  return {
    label: `${label} (${table.LogicalName}${suffix})`,
    value: table.LogicalName,
  }
}

function entitySetNameProperty(displayName = 'Table Entity Set Name', description?: string) {
  return Property.Dropdown({
    displayName,
    description: description ?? 'Dataverse EntitySetName. Use the metadata action if the dropdown cannot load tables.',
    required: true,
    auth: microsoftDynamicsCrmAuth,
    refreshers: [],
    options: async ({ auth }) => {
      if (!auth) {
        return { disabled: true, options: [], placeholder: 'Connect Microsoft Dataverse first.' }
      }
      try {
        const tables = await listDataverseTables(auth)
        return {
          disabled: false,
          options: tables.map(tableOption).filter((option): option is { label: string; value: string } => Boolean(option)),
        }
      } catch {
        return {
          disabled: false,
          options: [],
          placeholder: 'Failed to load tables. Map an EntitySetName such as accounts.',
        }
      }
    },
  })
}

function logicalNameProperty() {
  return Property.Dropdown({
    displayName: 'Table Logical Name',
    description: 'Dataverse logical table name, for example account. Use list_tables if the dropdown cannot load metadata.',
    required: true,
    auth: microsoftDynamicsCrmAuth,
    refreshers: [],
    options: async ({ auth }) => {
      if (!auth) {
        return { disabled: true, options: [], placeholder: 'Connect Microsoft Dataverse first.' }
      }
      try {
        const tables = await listDataverseTables(auth)
        return {
          disabled: false,
          options: tables.map(logicalNameOption).filter((option): option is { label: string; value: string } => Boolean(option)),
        }
      } catch {
        return {
          disabled: false,
          options: [],
          placeholder: 'Failed to load table metadata. Map a logical name such as account.',
        }
      }
    },
  })
}

const whoAmIAction = createAction({
  name: 'who_am_i',
  displayName: 'Who Am I',
  description: 'Validate the connection and return the Dataverse user, business unit, and organization IDs.',
  requireAuth: true,
  props: {},
  async run(context) {
    return dataverseRequest(context.auth, '/WhoAmI')
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List Dataverse tables and EntitySetName values from table metadata.',
  requireAuth: true,
  props: {
    includeCustom: Property.Checkbox({ displayName: 'Include Custom Tables', required: false, defaultValue: true }),
    includeSystem: Property.Checkbox({ displayName: 'Include System Tables', required: false, defaultValue: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const search = textValue(props.search)?.toLowerCase()
    const tables = await listDataverseTables(context.auth)
    const filtered = tables.filter(table => {
      if (props.includeCustom === false && table.IsCustomEntity === true) return false
      if (props.includeSystem !== true && (table.IsPrivate === true || table.IsIntersect === true)) return false
      if (!search) return true
      return [
        table.LogicalName,
        table.SchemaName,
        table.EntitySetName,
        localizedLabel(table.DisplayName),
      ].filter(Boolean).join(' ').toLowerCase().includes(search)
    })
    return { value: filtered, count: filtered.length }
  },
})

const getTableMetadataAction = createAction({
  name: 'get_table_metadata',
  displayName: 'Get Table Metadata',
  description: 'Get Dataverse metadata for one table, optionally including column metadata.',
  requireAuth: true,
  props: {
    logicalName: logicalNameProperty(),
    includeAttributes: Property.Checkbox({ displayName: 'Include Attributes', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const logicalName = normalizeLogicalName(props.logicalName)
    const includeAttributes = props.includeAttributes !== false
    return dataverseRequest(context.auth, `/EntityDefinitions(LogicalName='${logicalName}')`, {
      query: {
        '$select': 'LogicalName,SchemaName,EntitySetName,DisplayName,PrimaryIdAttribute,PrimaryNameAttribute,ChangeTrackingEnabled,IsCustomEntity',
        ...(includeAttributes ? {
          '$expand': 'Attributes($select=LogicalName,SchemaName,AttributeType,RequiredLevel,IsValidForCreate,IsValidForUpdate,IsValidForRead,DisplayName,Description)',
        } : {}),
      },
    })
  },
})

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'Query records from any Dataverse table with OData options.',
  requireAuth: true,
  props: {
    entitySetName: entitySetNameProperty(),
    select: Property.ShortText({ displayName: '$select', description: 'Comma-separated column names.', required: false }),
    filter: Property.LongText({ displayName: '$filter', required: false }),
    orderby: Property.ShortText({ displayName: '$orderby', required: false }),
    top: Property.Number({ displayName: '$top', description: 'Maximum 1000.', required: false, defaultValue: 100 }),
    includeFormattedValues: Property.Checkbox({ displayName: 'Include Formatted Values', required: false }),
    maxPageSize: Property.Number({ displayName: 'Max Page Size', description: 'Prefer: odata.maxpagesize, maximum 1000.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const query: JsonObject = {
      '$select': selectValue(props.select),
      '$filter': textValue(props.filter),
      '$orderby': textValue(props.orderby),
      '$top': clampNumber(props.top, 100, 1, 1000),
    }
    return dataverseRequest(context.auth, `/${normalizeEntitySetName(props.entitySetName)}`, {
      query,
      headers: {
        Prefer: preferHeader({
          includeFormattedValues: props.includeFormattedValues === true,
          maxPageSize: props.maxPageSize,
        }),
      },
    })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Retrieve one Dataverse record by GUID.',
  requireAuth: true,
  props: {
    entitySetName: entitySetNameProperty(),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Dataverse row GUID.', required: true }),
    select: Property.ShortText({ displayName: '$select', description: 'Comma-separated column names.', required: false }),
    expand: Property.ShortText({ displayName: '$expand', required: false }),
    includeFormattedValues: Property.Checkbox({ displayName: 'Include Formatted Values', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, recordPath(props.entitySetName, props.recordId), {
      query: {
        '$select': selectValue(props.select),
        '$expand': textValue(props.expand),
      },
      headers: {
        Prefer: preferHeader({ includeFormattedValues: props.includeFormattedValues === true }),
      },
    })
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create one Dataverse record in any table.',
  requireAuth: true,
  props: {
    entitySetName: entitySetNameProperty(),
    fields: Property.Json({ displayName: 'Fields', description: 'JSON object of Dataverse column values and @odata.bind lookup values.', required: true }),
    returnRepresentation: Property.Checkbox({ displayName: 'Return Representation', required: false }),
    select: Property.ShortText({ displayName: '$select', description: 'Columns to return when Return Representation is enabled.', required: false }),
    suppressDuplicateDetection: Property.Checkbox({ displayName: 'Suppress Duplicate Detection', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, `/${normalizeEntitySetName(props.entitySetName)}`, {
      method: 'POST',
      query: queryForRepresentation(props),
      headers: mutationHeaders(props),
      body: parseJsonObject(props.fields, 'Fields', true),
    })
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update one Dataverse record by GUID. Send only changed fields.',
  requireAuth: true,
  props: {
    entitySetName: entitySetNameProperty(),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Dataverse row GUID.', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'JSON object containing only fields to update.', required: true }),
    ifMatch: Property.ShortText({ displayName: 'If-Match', description: 'Defaults to * to prevent accidental upsert.', required: false, defaultValue: '*' }),
    returnRepresentation: Property.Checkbox({ displayName: 'Return Representation', required: false }),
    select: Property.ShortText({ displayName: '$select', description: 'Columns to return when Return Representation is enabled.', required: false }),
    suppressDuplicateDetection: Property.Checkbox({ displayName: 'Suppress Duplicate Detection', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, recordPath(props.entitySetName, props.recordId), {
      method: 'PATCH',
      query: queryForRepresentation(props),
      headers: mutationHeaders(props, { 'If-Match': textValue(props.ifMatch) ?? '*' }),
      body: parseJsonObject(props.fields, 'Fields', true),
    })
  },
})

const upsertRecordAction = createAction({
  name: 'upsert_record',
  displayName: 'Upsert Record',
  description: 'Create or update a Dataverse record using an explicit ID or alternate key predicate.',
  requireAuth: true,
  props: {
    entitySetName: entitySetNameProperty(),
    keyPredicate: Property.ShortText({
      displayName: 'Key Predicate',
      description: "For example accountnumber='ABC-123' or accountid=00000000-0000-0000-0000-000000000000.",
      required: true,
    }),
    fields: Property.Json({ displayName: 'Fields', description: 'JSON object of Dataverse column values. Do not include alternate key values.', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: true,
      defaultValue: 'allow_create_or_update',
      options: {
        options: [
          { label: 'Allow create or update', value: 'allow_create_or_update' },
          { label: 'Prevent create, update existing only', value: 'prevent_create' },
          { label: 'Prevent update, create only', value: 'prevent_update' },
        ],
      },
    }),
    returnRepresentation: Property.Checkbox({ displayName: 'Return Representation', required: false }),
    select: Property.ShortText({ displayName: '$select', description: 'Columns to return when Return Representation is enabled.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const mode = String(props.mode ?? 'allow_create_or_update')
    if (!UPSERT_MODES.includes(mode as typeof UPSERT_MODES[number])) throw new Error(`Unsupported upsert mode: ${mode}`)

    const modeHeaders: JsonObject = {}
    if (mode === 'prevent_create') modeHeaders['If-Match'] = '*'
    if (mode === 'prevent_update') modeHeaders['If-None-Match'] = '*'

    return dataverseRequest(context.auth, upsertPath(props.entitySetName, props.keyPredicate), {
      method: 'PATCH',
      query: queryForRepresentation(props),
      headers: mutationHeaders(props, modeHeaders),
      body: parseJsonObject(props.fields, 'Fields', true),
    })
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete one Dataverse record by GUID.',
  requireAuth: true,
  props: {
    entitySetName: entitySetNameProperty(),
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Dataverse row GUID.', required: true }),
    ifMatch: Property.ShortText({ displayName: 'If-Match', description: 'Optional ETag or *.', required: false, defaultValue: '*' }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Required to delete the record.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    requireConfirmation(props.confirmDelete, 'Deleting a Dataverse record requires confirmDelete=true.')
    return dataverseRequest(context.auth, recordPath(props.entitySetName, props.recordId), {
      method: 'DELETE',
      headers: { 'If-Match': textValue(props.ifMatch) ?? '*' },
    })
  },
})

const dataverseApiCallAction = createAction({
  name: 'dataverse_api_call',
  displayName: 'Dataverse API Call',
  description: 'Make a guarded custom Dataverse Web API call relative to /api/data/v9.2.',
  requireAuth: true,
  props: {
    path: Property.LongText({ displayName: 'Path', description: 'Relative Dataverse path starting with /, for example /WhoAmI.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    headers: Property.Json({ displayName: 'Headers', description: 'Custom headers. Authorization, host, content type, and OData version headers are not allowed.', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Request', description: 'Required for POST, PATCH, PUT, and DELETE custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const method = String(props.method ?? 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported Dataverse HTTP method: ${method}`)
    const path = String(props.path ?? '').trim()
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Custom Dataverse API path must start with a single /.')
    if (method !== 'GET') requireConfirmation(props.confirmMutation, 'Custom non-GET Dataverse API calls require confirmMutation=true.')

    return dataverseRequest(context.auth, path, {
      method,
      query: parseJsonObject(props.queryParams, 'Query Parameters', false),
      headers: parseJsonObject(props.headers, 'Headers', false),
      body: parseJsonValue(props.body, 'Body'),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Compatibility action for the previous Dynamics CRM connector. Make a custom Dataverse Web API call under /api/data/v9.2.',
  requireAuth: true,
  props: {
    url: Property.DynamicProperties({
      auth: microsoftDynamicsCrmAuth,
      displayName: '',
      required: true,
      refreshers: [],
      props: async ({ auth }) => {
        let baseUrl = 'https://contoso.api.crm.dynamics.com/api/data/v9.2'
        try {
          if (auth) {
            const value = getAuth(auth)
            baseUrl = `${value.hostUrl}${API_ROOT}`
          }
        } catch {
          // Keep a stable example while the connection is incomplete.
        }
        return {
          url: Property.ShortText({
            displayName: 'URL',
            description: `Use a relative path such as /WhoAmI or a full URL under ${baseUrl}.`,
            required: true,
            defaultValue: auth ? baseUrl : '',
          }),
        }
      },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    headers: Property.Object({
      displayName: 'Headers',
      description: 'Authorization and Dataverse protocol headers are injected automatically.',
      required: true,
    }),
    queryParams: Property.Object({
      displayName: 'Query Parameters',
      required: true,
    }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'none',
      options: {
        disabled: false,
        options: [
          { label: 'None', value: 'none' },
          { label: 'JSON', value: 'json' },
          { label: 'Form Data', value: 'form_data' },
          { label: 'Raw', value: 'raw' },
        ],
      },
    }),
    body: Property.DynamicProperties({
      auth: microsoftDynamicsCrmAuth,
      displayName: 'Body',
      refreshers: ['body_type'],
      required: false,
      props: async ({ body_type }) => bodyFields(String(body_type || 'none')),
    }),
    response_is_binary: Property.Checkbox({
      displayName: 'Response is Binary ?',
      description: 'Enable for files like PDFs, images, etc.',
      required: false,
      defaultValue: false,
    }),
    failsafe: Property.Checkbox({
      displayName: 'No Error on Failure',
      required: false,
    }),
    timeout: Property.Number({
      displayName: 'Timeout (in seconds)',
      required: false,
    }),
    followRedirects: Property.Checkbox({
      displayName: 'Follow redirects',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const auth = getAuth(context.auth)
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported Dataverse HTTP method: ${method}`)

    const headers = safeCustomHeaders(objectValue(props.headers))
    const body = await makeCustomBody(String(props.body_type ?? 'none'), props.body, headers)
    if (body !== undefined && ['GET', 'HEAD'].includes(method)) throw new Error(`${method} requests cannot include a body.`)

    const url = customDataverseUrl(auth.hostUrl, unwrapDynamicUrl(props.url), objectValue(props.queryParams))
    const controller = props.timeout && Number(props.timeout) > 0 ? new AbortController() : undefined
    const timeout = controller ? setTimeout(() => controller.abort(), Number(props.timeout) * 1000) : undefined

    try {
      let response: Response
      try {
        response = await fetchWithScopedRedirects(url, {
          method,
          headers: {
            Authorization: `Bearer ${auth.token}`,
            Accept: 'application/json',
            'OData-MaxVersion': '4.0',
            'OData-Version': '4.0',
            ...headers,
          },
          body: ['GET', 'HEAD'].includes(method) ? undefined : body,
          signal: controller?.signal,
        }, new URL(auth.hostUrl).origin, props.followRedirects === true)
      } finally {
        if (timeout) clearTimeout(timeout)
      }

      const responseHeaders = Object.fromEntries(response.headers.entries())
      if (props.response_is_binary === true) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!response.ok) {
          const message = new TextDecoder().decode(bytes)
          if (props.failsafe === true) return `Microsoft Dataverse API error (${response.status}): ${message || response.statusText}`
          throw new Error(`Microsoft Dataverse API error (${response.status}): ${message || response.statusText}`)
        }
        const file = await context.files.write(fileWriteInput(context, `output.${contentTypeExtension(response.headers.get('content-type'))}`, bytes))
        return { status: response.status, headers: responseHeaders, body: file }
      }

      const payload = await parseDataverseResponse(response)
      const result = { status: response.status, headers: responseHeaders, body: payload }
      if (!response.ok) {
        const message = dataverseErrorMessage(payload) ?? (typeof payload === 'string' ? payload : JSON.stringify(payload))
        if (props.failsafe === true) return `Microsoft Dataverse API error (${response.status}): ${message || response.statusText}`
        throw new Error(`Microsoft Dataverse API error (${response.status}): ${message || response.statusText}`)
      }
      return result
    } catch (error) {
      if (props.failsafe === true) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

const legacyCreateRecordAction = createAction({
  name: 'dynamics_crm_create_record',
  displayName: 'Create Record',
  description: 'Compatibility action for the previous Dynamics CRM connector. Creates a Dataverse record by EntitySetName.',
  requireAuth: true,
  props: {
    entityType: entitySetNameProperty('Entity Type', 'Dataverse EntitySetName, for example accounts.'),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, `/${normalizeEntitySetName(props.entityType, 'Entity Type')}`, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: parseJsonObject(props.fields, 'Fields', true),
    })
  },
})

const legacyGetRecordAction = createAction({
  name: 'dynamics_crm_get_record',
  displayName: 'Get Record',
  description: 'Compatibility action for the previous Dynamics CRM connector. Retrieves a Dataverse record by GUID.',
  requireAuth: true,
  props: {
    entityType: entitySetNameProperty('Entity Type', 'Dataverse EntitySetName, for example accounts.'),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, recordPath(props.entityType, props.recordId))
  },
})

const legacyUpdateRecordAction = createAction({
  name: 'dynamics_crm_update_record',
  displayName: 'Update Record',
  description: 'Compatibility action for the previous Dynamics CRM connector. Updates a Dataverse record by GUID.',
  requireAuth: true,
  props: {
    entityType: entitySetNameProperty('Entity Type', 'Dataverse EntitySetName, for example accounts.'),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, recordPath(props.entityType, props.recordId), {
      method: 'PATCH',
      headers: {
        Prefer: 'return=representation',
      },
      body: parseJsonObject(props.fields, 'Fields', true),
    })
  },
})

const legacyDeleteRecordAction = createAction({
  name: 'dynamics_crm_delete_record',
  displayName: 'Delete Record',
  description: 'Compatibility action for the previous Dynamics CRM connector. Deletes a Dataverse record by GUID.',
  requireAuth: true,
  props: {
    entityType: entitySetNameProperty('Entity Type', 'Dataverse EntitySetName, for example accounts.'),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return dataverseRequest(context.auth, recordPath(props.entityType, props.recordId), {
      method: 'DELETE',
      headers: { 'If-Match': '*' },
    })
  },
})

export const microsoftDynamicsCrm = createPiece({
  displayName: 'Microsoft Dataverse / Dynamics 365 CRM',
  auth: microsoftDynamicsCrmAuth,
  description: 'Work with Microsoft Dataverse tables and Dynamics 365 CRM data through the Dataverse Web API.',
  minimumSupportedRelease: '0.27.1',
  logoUrl: 'https://weavz.io/integrations/microsoft-dynamics-crm.svg',
  authors: ['Weavz'],
  categories: [PieceCategory.SALES_AND_CRM],
  actions: [
    whoAmIAction,
    listTablesAction,
    getTableMetadataAction,
    listRecordsAction,
    getRecordAction,
    createRecordAction,
    updateRecordAction,
    upsertRecordAction,
    deleteRecordAction,
    dataverseApiCallAction,
    customApiCallAction,
    legacyCreateRecordAction,
    legacyGetRecordAction,
    legacyUpdateRecordAction,
    legacyDeleteRecordAction,
  ],
  triggers: [],
})
