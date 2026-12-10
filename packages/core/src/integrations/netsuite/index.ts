import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type NetSuiteAuthShape = {
  accountId?: string
  accessToken?: string
  access_token?: string
  secret_text?: string
  props?: {
    accountId?: string
    accessToken?: string
    access_token?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const COMMON_RECORD_TYPES = [
  'customer',
  'vendor',
  'contact',
  'inventoryItem',
  'salesOrder',
  'invoice',
  'purchaseOrder',
  'vendorBill',
  'customerPayment',
  'vendorPayment',
  'journalEntry',
]

const netsuiteAuth = PieceAuth.CustomAuth({
  displayName: 'NetSuite OAuth2 Bearer Token',
  required: true,
  props: {
    accountId: Property.ShortText({
      displayName: 'Account ID',
      description: 'NetSuite account-specific domain prefix, for example 1234567 or 1234567-sb1.',
      required: true,
    }),
    accessToken: PieceAuth.SecretText({
      displayName: 'OAuth2 Access Token',
      description: 'Bearer access token issued by NetSuite OAuth2 for REST Web Services.',
      required: true,
    }),
  },
})

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanBody(body: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function normalizeAccountId(accountId: string): string {
  const normalized = accountId.trim().toLowerCase().replace(/_/g, '-')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(normalized)) {
    throw new Error('NetSuite account ID must contain only letters, numbers, and hyphens.')
  }
  return normalized
}

function authValue(auth: unknown): { accountId: string; accessToken: string } {
  const value = auth as NetSuiteAuthShape | undefined
  const accountId = value?.props?.accountId ?? value?.accountId
  const accessToken = value?.props?.accessToken
    ?? value?.props?.access_token
    ?? value?.props?.secret_text
    ?? value?.accessToken
    ?? value?.access_token
    ?? value?.secret_text
  if (!accountId) throw new Error('NetSuite account ID is missing.')
  if (!accessToken) throw new Error('NetSuite OAuth2 access token is missing.')
  return { accountId: normalizeAccountId(accountId), accessToken }
}

function baseUrl(accountId: string): string {
  return `https://${normalizeAccountId(accountId)}.suitetalk.api.netsuite.com/services/rest`
}

function appendQuery(url: URL, queryParams?: JsonObject): void {
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function netsuiteUrl(accountId: string, path: string, queryParams?: JsonObject): URL {
  if (!path.startsWith('/')) throw new Error('NetSuite REST path must start with /.')
  const url = new URL(`${baseUrl(accountId)}${path}`)
  if (url.hostname !== `${normalizeAccountId(accountId)}.suitetalk.api.netsuite.com`) {
    throw new Error('NetSuite REST calls must use the account-specific SuiteTalk domain.')
  }
  appendQuery(url, queryParams)
  return url
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function netsuiteRequest(
  auth: unknown,
  path: string,
  method = 'GET',
  body?: unknown,
  queryParams?: JsonObject,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  const { accountId, accessToken } = authValue(auth)
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(netsuiteUrl(accountId, path, queryParams).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`NetSuite REST API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function recordPath(recordType: string, id?: string): string {
  const base = `/record/v1/${encodeSegment(recordType)}`
  return id ? `${base}/${encodeSegment(id)}` : base
}

function commonQuery(props: JsonObject): JsonObject {
  return cleanBody({
    q: props.q,
    limit: props.limit,
    offset: props.offset,
    expandSubResources: props.expandSubResources,
  })
}

function recordProps(requiredId = false) {
  return {
    recordType: Property.ShortText({ displayName: 'Record Type', description: 'NetSuite REST record ID, for example customer, salesOrder, or customrecord_mytype.', required: true }),
    ...(requiredId ? { recordId: Property.ShortText({ displayName: 'Record ID', required: true }) } : {}),
  }
}

const testConnectionAction = createAction({
  name: 'test_connection',
  displayName: 'Test Connection',
  description: 'Check NetSuite REST connectivity using the system server time endpoint.',
  requireAuth: true,
  props: {},
  async run(context) {
    return netsuiteRequest(context.auth, '/system/v1/serverTime')
  },
})

const getMetadataCatalogAction = createAction({
  name: 'get_metadata_catalog',
  displayName: 'Get Metadata Catalog',
  description: 'Get NetSuite REST metadata catalog or metadata for a specific record type.',
  requireAuth: true,
  props: {
    recordType: Property.ShortText({ displayName: 'Record Type', required: false }),
    select: Property.ShortText({ displayName: 'Select Records', description: 'Comma-separated metadata selection for the metadata catalog.', required: false }),
    responseFormat: Property.StaticDropdown({
      displayName: 'Response Format',
      required: false,
      defaultValue: 'json',
      options: {
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'OpenAPI/Swagger', value: 'swagger' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordType?: string; select?: string; responseFormat?: string }
    const path = props.recordType
      ? `/record/v1/metadata-catalog/${encodeSegment(props.recordType)}`
      : '/record/v1/metadata-catalog'
    return netsuiteRequest(
      context.auth,
      path,
      'GET',
      undefined,
      cleanBody({ select: props.select }),
      props.responseFormat === 'swagger' ? { Accept: 'application/swagger+json' } : undefined,
    )
  },
})

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List NetSuite records with optional REST record collection filtering.',
  requireAuth: true,
  props: {
    ...recordProps(false),
    q: Property.LongText({ displayName: 'Record Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    expandSubResources: Property.Checkbox({ displayName: 'Expand Subresources', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { recordType: string }
    return netsuiteRequest(context.auth, recordPath(props.recordType), 'GET', undefined, commonQuery(props))
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a NetSuite record by internal ID.',
  requireAuth: true,
  props: recordProps(true),
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; recordId: string }
    return netsuiteRequest(context.auth, recordPath(props.recordType, props.recordId))
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a NetSuite record.',
  requireAuth: true,
  props: {
    ...recordProps(false),
    record: Property.Json({ displayName: 'Record Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; record: JsonObject }
    return netsuiteRequest(context.auth, recordPath(props.recordType), 'POST', props.record)
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Patch a NetSuite record by internal ID.',
  requireAuth: true,
  props: {
    ...recordProps(true),
    record: Property.Json({ displayName: 'Record Patch', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; recordId: string; record: JsonObject }
    return netsuiteRequest(context.auth, recordPath(props.recordType, props.recordId), 'PATCH', props.record)
  },
})

const replaceRecordAction = createAction({
  name: 'replace_record',
  displayName: 'Replace Record',
  description: 'Replace a NetSuite record by internal ID.',
  requireAuth: true,
  props: {
    ...recordProps(true),
    record: Property.Json({ displayName: 'Replacement Record', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; recordId: string; record: JsonObject }
    return netsuiteRequest(context.auth, recordPath(props.recordType, props.recordId), 'PUT', props.record)
  },
})

const upsertRecordByExternalIdAction = createAction({
  name: 'upsert_record_by_external_id',
  displayName: 'Upsert Record by External ID',
  description: 'Create or update a NetSuite record using an external ID.',
  requireAuth: true,
  props: {
    ...recordProps(false),
    externalId: Property.ShortText({ displayName: 'External ID', required: true }),
    record: Property.Json({ displayName: 'Record Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; externalId: string; record: JsonObject }
    return netsuiteRequest(context.auth, recordPath(props.recordType, `eid:${props.externalId}`), 'PUT', props.record)
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a NetSuite record by internal ID.',
  requireAuth: true,
  props: recordProps(true),
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; recordId: string }
    return netsuiteRequest(context.auth, recordPath(props.recordType, props.recordId), 'DELETE')
  },
})

const transformRecordAction = createAction({
  name: 'transform_record',
  displayName: 'Transform Record',
  description: 'Transform one NetSuite record into another type, such as salesOrder to invoice.',
  requireAuth: true,
  props: {
    sourceRecordType: Property.ShortText({ displayName: 'Source Record Type', required: true }),
    sourceRecordId: Property.ShortText({ displayName: 'Source Record ID', required: true }),
    targetRecordType: Property.ShortText({ displayName: 'Target Record Type', required: true }),
    record: Property.Json({ displayName: 'Optional Transform Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { sourceRecordType: string; sourceRecordId: string; targetRecordType: string; record?: JsonObject }
    return netsuiteRequest(
      context.auth,
      `/record/v1/${encodeSegment(props.sourceRecordType)}/${encodeSegment(props.sourceRecordId)}/!transform/${encodeSegment(props.targetRecordType)}`,
      'POST',
      props.record ?? {},
    )
  },
})

const executeRecordActionAction = createAction({
  name: 'execute_record_action',
  displayName: 'Execute Record Action',
  description: 'Execute a NetSuite REST record action such as approve, void, or close when supported by metadata.',
  requireAuth: true,
  props: {
    ...recordProps(true),
    actionName: Property.ShortText({ displayName: 'Action Name', required: true }),
    body: Property.Json({ displayName: 'Action Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recordType: string; recordId: string; actionName: string; body?: JsonObject }
    return netsuiteRequest(context.auth, `${recordPath(props.recordType, props.recordId)}/@${encodeSegment(props.actionName)}`, 'POST', props.body ?? {})
  },
})

const runSuiteqlAction = createAction({
  name: 'run_suiteql',
  displayName: 'Run SuiteQL',
  description: 'Execute a SuiteQL query through SuiteTalk REST Web Services.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'SuiteQL Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    requireOrderByForPaging: Property.Checkbox({ displayName: 'Require ORDER BY for Paging', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { query: string; limit?: number; offset?: number; requireOrderByForPaging?: boolean }
    if ((props.offset ?? 0) > 0 && props.requireOrderByForPaging !== false && !/\border\s+by\b/i.test(props.query)) {
      throw new Error('SuiteQL paging requires a deterministic ORDER BY clause.')
    }
    return netsuiteRequest(context.auth, '/query/v1/suiteql', 'POST', { q: props.query }, cleanBody({ limit: props.limit, offset: props.offset }), { Prefer: 'transient' })
  },
})

const listDatasetsAction = createAction({
  name: 'list_datasets',
  displayName: 'List Datasets',
  description: 'List SuiteAnalytics Workbook datasets exposed through REST web services.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return netsuiteRequest(context.auth, '/query/v1/dataset/', 'GET', undefined, cleanBody({ limit: props.limit, offset: props.offset }))
  },
})

const executeDatasetAction = createAction({
  name: 'execute_dataset',
  displayName: 'Execute Dataset',
  description: 'Execute a SuiteAnalytics Workbook dataset by ID.',
  requireAuth: true,
  props: {
    datasetId: Property.ShortText({ displayName: 'Dataset ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { datasetId: string; limit?: number; offset?: number }
    return netsuiteRequest(context.auth, `/query/v1/dataset/${encodeSegment(props.datasetId)}/result`, 'GET', undefined, cleanBody({ limit: props.limit, offset: props.offset }))
  },
})

function commonRecordAction(name: string, displayName: string, recordType: string, method: 'GET' | 'POST' | 'PATCH') {
  const needsId = method !== 'POST'
  return createAction({
    name,
    displayName,
    description: `${displayName} through the NetSuite ${recordType} REST record endpoint.`,
    requireAuth: true,
    props: {
      ...(needsId ? { recordId: Property.ShortText({ displayName: 'Record ID', required: true }) } : {}),
      ...(method === 'GET' ? {} : { record: Property.Json({ displayName: 'Record Body', required: true }) }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { recordId?: string; record?: JsonObject }
      return netsuiteRequest(context.auth, recordPath(recordType, props.recordId), method, method === 'GET' ? undefined : props.record)
    },
  })
}

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom NetSuite REST call under /services/rest.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /record/v1/customer/123 or /query/v1/suiteql.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { path: string; method: string; queryParams?: JsonObject; body?: unknown; failsafe?: boolean }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported NetSuite HTTP method: ${method}`)
    if (!/^\/(record|query|system|async|commerce|transaction)s?\/?/i.test(props.path)) {
      throw new Error('NetSuite custom API path must target a SuiteTalk REST service path such as /record/v1 or /query/v1.')
    }
    try {
      return await netsuiteRequest(context.auth, props.path, method, props.body, props.queryParams, method === 'POST' && props.path.includes('/suiteql') ? { Prefer: 'transient' } : undefined)
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function suiteqlItems(response: unknown): JsonObject[] {
  const items = objectValue(response)?.items
  return Array.isArray(items) ? items.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

function itemKey(item: JsonObject, idField: string): string {
  return String(item[idField] ?? item.id ?? item.internalId ?? JSON.stringify(item).slice(0, 120))
}

function itemMarker(item: JsonObject, markerField: string): string {
  return String(item[markerField] ?? item.lastModifiedDate ?? item.dateCreated ?? JSON.stringify(item))
}

async function pollSuiteqlRows(store: PollingStore, items: JsonObject[], idField: string, markerField: string, prefix: string): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(prefix)) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const key = itemKey(item, idField)
    const marker = itemMarker(item, markerField)
    next[key] = marker
    if (previous[key] !== undefined && previous[key] !== marker) {
      changed.push({ ...item, _dedupe_key: `netsuite:${prefix}:${key}:${marker}` })
    }
  }
  await store.put(prefix, next)
  return changed
}

const suiteqlRowsChangedTrigger = createTrigger({
  name: 'suiteql_rows_changed',
  displayName: 'SuiteQL Rows Changed',
  description: 'Poll a deterministic SuiteQL query and emit rows whose marker changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'SuiteQL Query', description: 'Use a deterministic ORDER BY clause for stable paging.', required: true }),
    idField: Property.ShortText({ displayName: 'ID Field', required: false, defaultValue: 'id' }),
    markerField: Property.ShortText({ displayName: 'Marker Field', required: false, defaultValue: 'lastmodifieddate' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
  },
  sampleData: { id: '123', lastmodifieddate: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.delete('suiteqlRows')
  },
  async onDisable(context) {
    await context.store.delete('suiteqlRows')
  },
  async run(context) {
    const props = context.propsValue as { query: string; idField?: string; markerField?: string; limit?: number }
    const response = await netsuiteRequest(context.auth, '/query/v1/suiteql', 'POST', { q: props.query }, cleanBody({ limit: props.limit ?? 1000, offset: 0 }), { Prefer: 'transient' })
    return pollSuiteqlRows(context.store, suiteqlItems(response), props.idField || 'id', props.markerField || 'lastmodifieddate', 'suiteqlRows')
  },
})

const recordRowsChangedTrigger = createTrigger({
  name: 'record_rows_changed',
  displayName: 'Record Rows Changed',
  description: 'Poll a NetSuite record-type SuiteQL query by record type and emit changed rows after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    recordType: Property.ShortText({ displayName: 'Record/Table Type', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id, lastmodifieddate' }),
    whereClause: Property.LongText({ displayName: 'WHERE Clause', required: false }),
    orderBy: Property.ShortText({ displayName: 'ORDER BY', required: false, defaultValue: 'lastmodifieddate, id' }),
    idField: Property.ShortText({ displayName: 'ID Field', required: false, defaultValue: 'id' }),
    markerField: Property.ShortText({ displayName: 'Marker Field', required: false, defaultValue: 'lastmodifieddate' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 1000 }),
  },
  sampleData: { id: '123', lastmodifieddate: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.delete('recordRows')
  },
  async onDisable(context) {
    await context.store.delete('recordRows')
  },
  async run(context) {
    const props = context.propsValue as { recordType: string; fields?: string; whereClause?: string; orderBy?: string; idField?: string; markerField?: string; limit?: number }
    if (!/^[a-zA-Z0-9_]+$/.test(props.recordType)) throw new Error('Record/table type must be a simple NetSuite identifier.')
    const query = `SELECT ${props.fields || 'id, lastmodifieddate'} FROM ${props.recordType}${props.whereClause ? ` WHERE ${props.whereClause}` : ''} ORDER BY ${props.orderBy || 'lastmodifieddate, id'}`
    const response = await netsuiteRequest(context.auth, '/query/v1/suiteql', 'POST', { q: query }, cleanBody({ limit: props.limit ?? 1000, offset: 0 }), { Prefer: 'transient' })
    return pollSuiteqlRows(context.store, suiteqlItems(response), props.idField || 'id', props.markerField || 'lastmodifieddate', 'recordRows')
  },
})

function webhookSecretMatches(context: any, sharedSecret?: string): boolean | undefined {
  if (!sharedSecret) return undefined
  const body = objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
  const headers = objectValue(context.payload?.headers) ?? {}
  const query = objectValue(context.payload?.query) ?? objectValue(context.payload?.queryParams) ?? {}
  const headerSecret = Object.entries(headers).find(([key]) => key.toLowerCase() === 'x-weavz-secret')?.[1]
  return [body.secret, query.secret, headerSecret].some(value => value === sharedSecret)
}

const restletWebhookReceivedTrigger = createTrigger({
  name: 'restlet_webhook_received',
  displayName: 'RESTlet Webhook Received',
  description: 'Receive customer-deployed SuiteScript/RESTlet webhook events from NetSuite.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({
      value: `## Setup Instructions

NetSuite does not expose a native REST webhook subscription API. To push events, deploy a SuiteScript User Event or RESTlet that POSTs JSON to:

\`{{webhookUrl}}\`

For shared-secret checking, send \`x-weavz-secret\`, a \`secret\` query parameter, or a \`secret\` field in the JSON body.`,
    }),
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
    sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
    requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
  },
  sampleData: { eventType: 'afterSubmit', recordType: 'customer', id: '123', lastModifiedDate: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string; sharedSecret?: string; requireSharedSecret?: boolean }
    const body = objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
    if (props.eventType && body.eventType !== props.eventType) return []
    const verified = webhookSecretMatches(context, props.sharedSecret)
    if (props.requireSharedSecret && verified !== true) return []
    const key = `${body.recordType ?? 'record'}:${body.id ?? body.recordId ?? 'unknown'}:${body.lastModifiedDate ?? body.timestamp ?? ''}`
    return [{ ...body, _dedupe_key: `netsuite:webhook:${key}`, ...(verified !== undefined ? { _shared_secret_verified: verified } : {}) }]
  },
})

export const netsuite = createPiece({
  displayName: 'NetSuite',
  description: 'Automate NetSuite REST Web Services records, SuiteQL, datasets, transforms, actions, and polling',
  logoUrl: 'https://cdn.activepieces.com/pieces/netsuite.png',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: netsuiteAuth,
  actions: [
    testConnectionAction,
    getMetadataCatalogAction,
    listRecordsAction,
    getRecordAction,
    createRecordAction,
    updateRecordAction,
    replaceRecordAction,
    upsertRecordByExternalIdAction,
    deleteRecordAction,
    transformRecordAction,
    executeRecordActionAction,
    runSuiteqlAction,
    listDatasetsAction,
    executeDatasetAction,
    commonRecordAction('get_customer', 'Get Customer', 'customer', 'GET'),
    commonRecordAction('create_customer', 'Create Customer', 'customer', 'POST'),
    commonRecordAction('update_customer', 'Update Customer', 'customer', 'PATCH'),
    commonRecordAction('get_vendor', 'Get Vendor', 'vendor', 'GET'),
    commonRecordAction('create_vendor', 'Create Vendor', 'vendor', 'POST'),
    commonRecordAction('get_sales_order', 'Get Sales Order', 'salesOrder', 'GET'),
    commonRecordAction('create_sales_order', 'Create Sales Order', 'salesOrder', 'POST'),
    commonRecordAction('get_invoice', 'Get Invoice', 'invoice', 'GET'),
    commonRecordAction('create_invoice', 'Create Invoice', 'invoice', 'POST'),
    commonRecordAction('get_purchase_order', 'Get Purchase Order', 'purchaseOrder', 'GET'),
    commonRecordAction('create_purchase_order', 'Create Purchase Order', 'purchaseOrder', 'POST'),
    commonRecordAction('get_inventory_item', 'Get Inventory Item', 'inventoryItem', 'GET'),
    commonRecordAction('create_journal_entry', 'Create Journal Entry', 'journalEntry', 'POST'),
    customApiCallAction,
  ],
  triggers: [
    suiteqlRowsChangedTrigger,
    recordRowsChangedTrigger,
    restletWebhookReceivedTrigger,
  ],
})

export const netsuiteCommonRecordTypes = COMMON_RECORD_TYPES
