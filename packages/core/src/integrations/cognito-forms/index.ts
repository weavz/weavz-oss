import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type CognitoAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const API_BASE_URL = 'https://www.cognitoforms.com/api'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const

function cognitoToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as CognitoAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Cognito Forms API token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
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

function valueToQueryParam(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQuery(url: URL, queryParams?: JsonObject): void {
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const serialized = valueToQueryParam(item)
        if (serialized !== undefined) url.searchParams.append(key, serialized)
      }
      continue
    }
    const serialized = valueToQueryParam(value)
    if (serialized !== undefined) url.searchParams.set(key, serialized)
  }
}

function apiUrl(path: string, queryParams?: JsonObject): URL {
  const normalized = path.replace(/^https?:\/\/[^/]+\/api\//i, '').replace(/^\/?api\/?/i, '').replace(/^\/+/, '')
  const url = new URL(`${API_BASE_URL}/${normalized}`)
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

async function cognitoRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
  queryParams?: JsonObject,
): Promise<unknown> {
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  if (hasBody) headers['Content-Type'] = 'application/json'
  const response = await fetch(apiUrl(path, queryParams).toString(), {
    method,
    headers,
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Cognito Forms API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function extensionFromContentType(contentType: string | null): string {
  const normalized = (contentType || '').split(';')[0].trim().toLowerCase()
  if (normalized === 'application/pdf') return 'pdf'
  if (normalized === 'application/json') return 'json'
  if (normalized.includes('wordprocessingml')) return 'docx'
  if (normalized.includes('spreadsheetml')) return 'xlsx'
  if (normalized.includes('text/')) return 'txt'
  if (normalized.includes('image/png')) return 'png'
  if (normalized.includes('image/jpeg')) return 'jpg'
  return 'bin'
}

async function downloadCognitoFile(context: any, path: string, fileNamePrefix: string) {
  const response = await fetch(apiUrl(path).toString(), {
    headers: {
      Authorization: `Bearer ${cognitoToken(context.auth)}`,
      Accept: '*/*',
    },
  })
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok) throw new Error(`Cognito Forms file request failed (${response.status}): ${new TextDecoder().decode(bytes)}`)
  const extension = extensionFromContentType(response.headers.get('content-type'))
  const file = await context.files.write(fileWriteInput(context, `${fileNamePrefix}.${extension}`, bytes))
  return {
    file,
    sizeBytes: bytes.length,
    contentType: response.headers.get('content-type'),
  }
}

const listFormsAction = createAction({
  name: 'list_forms',
  displayName: 'List Forms',
  description: 'List forms accessible to the API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cognitoRequest(cognitoToken(context.auth), '/forms')
  },
})

const getFormSchemaAction = createAction({
  name: 'get_form_schema',
  displayName: 'Get Form Schema',
  description: 'Get a Cognito Forms form schema by form ID.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
  },
  async run(context) {
    const { formId } = context.propsValue as unknown as { formId: string }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/schema`)
  },
})

const setPublicLinkAvailabilityAction = createAction({
  name: 'set_public_link_availability',
  displayName: 'Set Public Link Availability',
  description: 'Set public link availability for a form.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    availability: Property.Json({ displayName: 'Availability Payload', required: true }),
  },
  async run(context) {
    const { formId, availability } = context.propsValue as unknown as { formId: string; availability: JsonObject }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/public-link-availability`, 'POST', availability)
  },
})

const createEntryAction = createAction({
  name: 'create_entry',
  displayName: 'Create Entry',
  description: 'Submit/create an entry for a form.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    entry: Property.Json({ displayName: 'Entry', required: true }),
  },
  async run(context) {
    const { formId, entry } = context.propsValue as unknown as { formId: string; entry: JsonObject }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/entries`, 'POST', entry)
  },
})

const getEntryAction = createAction({
  name: 'get_entry',
  displayName: 'Get Entry',
  description: 'Get one entry by form ID and entry ID.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', required: true }),
  },
  async run(context) {
    const { formId, entryId } = context.propsValue as unknown as { formId: string; entryId: string }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/entries/${encodeSegment(entryId)}`)
  },
})

const updateEntryAction = createAction({
  name: 'update_entry',
  displayName: 'Update Entry',
  description: 'Patch/update one entry by form ID and entry ID.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', required: true }),
    entry: Property.Json({ displayName: 'Entry Update', required: true }),
  },
  async run(context) {
    const { formId, entryId, entry } = context.propsValue as unknown as { formId: string; entryId: string; entry: JsonObject }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/entries/${encodeSegment(entryId)}`, 'PATCH', entry)
  },
})

const deleteEntryAction = createAction({
  name: 'delete_entry',
  displayName: 'Delete Entry',
  description: 'Delete one entry by form ID and entry ID.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', required: true }),
  },
  async run(context) {
    const { formId, entryId } = context.propsValue as unknown as { formId: string; entryId: string }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/entries/${encodeSegment(entryId)}`, 'DELETE')
  },
})

const importEntriesAction = createAction({
  name: 'import_entries',
  displayName: 'Import Entries',
  description: 'Start a bulk import of entries for a form.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    importPayload: Property.Json({ displayName: 'Import Payload', required: true }),
  },
  async run(context) {
    const { formId, importPayload } = context.propsValue as unknown as { formId: string; importPayload: JsonObject }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/import-entries`, 'POST', importPayload)
  },
})

const getImportStatusAction = createAction({
  name: 'get_import_status',
  displayName: 'Get Import Status',
  description: 'Get status for a Cognito Forms entry import.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    importId: Property.ShortText({ displayName: 'Import ID', required: true }),
  },
  async run(context) {
    const { formId, importId } = context.propsValue as unknown as { formId: string; importId: string }
    return cognitoRequest(cognitoToken(context.auth), `/forms/${encodeSegment(formId)}/import-status/${encodeSegment(importId)}`)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a file for use in Cognito Forms entry payloads.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    fieldName: Property.ShortText({ displayName: 'Field Name', required: false, defaultValue: 'file' }),
  },
  async run(context) {
    const { file, fieldName } = context.propsValue as unknown as { file: unknown; fieldName?: string }
    const resolved = await resolveFileInput(file)
    const form = new FormData()
    form.append(fieldName || 'file', new Blob([resolved.bytes], { type: resolved.mimeType }), resolved.filename || 'file')
    const response = await fetch(apiUrl('/files').toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${cognitoToken(context.auth)}` },
      body: form,
    })
    const body = await readBody(response)
    if (!response.ok) throw new Error(`Cognito Forms file upload failed (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
    return body
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Download an uploaded file attached to an entry.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { formId, entryId, fileId } = context.propsValue as unknown as { formId: string; entryId: string; fileId: string }
    return downloadCognitoFile(context, `/forms/${encodeSegment(formId)}/entries/${encodeSegment(entryId)}/files/${encodeSegment(fileId)}`, `cognito-file-${fileId}`)
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Generated Document',
  description: 'Download a generated document by form ID, entry ID, and template ID.',
  requireAuth: true,
  props: {
    formId: Property.ShortText({ displayName: 'Form ID', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', required: true }),
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const { formId, entryId, templateId } = context.propsValue as unknown as { formId: string; entryId: string; templateId: string }
    return downloadCognitoFile(context, `/forms/${encodeSegment(formId)}/entries/${encodeSegment(entryId)}/documents/${encodeSegment(templateId)}`, `cognito-document-${templateId}`)
  },
})

function odataUrl(rawUrl: string, queryParams?: JsonObject): URL {
  const url = new URL(rawUrl)
  if (!/(\.|^)cognitoforms\.com$/i.test(url.hostname)) {
    throw new Error('Cognito Forms OData URLs must be on cognitoforms.com')
  }
  appendQuery(url, queryParams)
  return url
}

const queryODataViewAction = createAction({
  name: 'query_odata_view',
  displayName: 'Query OData View',
  description: 'Query a generated Cognito Forms OData entry-view URL with supported OData query parameters.',
  requireAuth: false,
  props: {
    odataUrl: Property.ShortText({ displayName: 'OData URL', description: 'Generated OData URL from Cognito Forms. It usually includes access_token.', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
    filter: Property.LongText({ displayName: '$filter', required: false }),
    orderBy: Property.ShortText({ displayName: '$orderby', required: false }),
    top: Property.Number({ displayName: '$top', required: false }),
    skip: Property.Number({ displayName: '$skip', required: false }),
    count: Property.Checkbox({ displayName: '$count', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { odataUrl: string }
    const response = await fetch(odataUrl(props.odataUrl, cleanBody({
      $select: props.select,
      $filter: props.filter,
      $orderby: props.orderBy,
      $top: props.top,
      $skip: props.skip,
      $count: props.count === true ? 'true' : undefined,
    })).toString(), {
      headers: { Accept: 'application/json' },
    })
    const body = await readBody(response)
    if (!response.ok) throw new Error(`Cognito Forms OData error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
    return body
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Cognito Forms REST API call.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative /api path such as /forms or /forms/{formId}/entries/{entryId}', required: true }),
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
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) {
      throw new Error(`Unsupported Cognito Forms HTTP method: ${method}`)
    }
    try {
      return await cognitoRequest(cognitoToken(context.auth), props.path, method, props.body, props.queryParams)
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function queryValue(query: unknown, name: string): string | undefined {
  const value = objectValue(query)?.[name]
  return hasValue(value) ? String(value) : undefined
}

function sharedSecretMatches(context: any, sharedSecret?: string): boolean | undefined {
  if (!sharedSecret) return undefined
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const query = context.payload?.query ?? context.payload?.queryParams
  return [
    headerValue(headers, 'x-cognitoforms-weavz-secret'),
    headerValue(headers, 'x-weavz-secret'),
    queryValue(query, 'secret'),
    objectValue(body)?.secret,
  ].some(value => value === sharedSecret)
}

function webhookDedupeKey(body: JsonObject, eventType?: string): string {
  const entry = objectValue(body.Entry)
  return `cognito:${eventType || body.event || 'entry'}:${body.Id ?? body.id ?? entry?.Id ?? entry?.id ?? JSON.stringify(body).slice(0, 120)}:${body.DateSubmitted ?? body.DateUpdated ?? body.Timestamp ?? ''}`
}

const webhookInstructions = `## Setup Instructions

In Cognito Forms, enable **Post JSON Data to a Website** in the form settings and set the Submit, Update, or Delete endpoint to:

\`{{webhookUrl}}\`

Cognito Forms public webhook docs do not define a request signature. If you need shared-secret checking, add \`?secret=<value>\` to the webhook URL or configure an intermediary to send \`x-weavz-secret\`.`

const entryWebhookReceivedTrigger = createTrigger({
  name: 'entry_webhook_received',
  displayName: 'Entry Webhook Received',
  description: 'Receive Cognito Forms JSON webhooks for submitted, updated, or deleted entries.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
    eventType: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      options: { options: [{ label: 'Submitted', value: 'submitted' }, { label: 'Updated', value: 'updated' }, { label: 'Deleted', value: 'deleted' }] },
    }),
    sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
    requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
  },
  sampleData: { Id: 'entry-1', Name: 'Ada Lovelace', Email: 'ada@example.com' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string; sharedSecret?: string; requireSharedSecret?: boolean }
    const secretVerified = sharedSecretMatches(context, props.sharedSecret)
    if (props.requireSharedSecret && secretVerified !== true) return []
    const body = webhookBody(context)
    return [{
      ...body,
      _event_type: props.eventType || 'entry',
      _dedupe_key: webhookDedupeKey(body, props.eventType),
      ...(secretVerified !== undefined ? { _shared_secret_verified: secretVerified } : {}),
    }]
  },
})

function odataItems(body: unknown): JsonObject[] {
  if (Array.isArray(body)) return body.filter((item): item is JsonObject => Boolean(objectValue(item)))
  const value = objectValue(body)?.value
  return Array.isArray(value) ? value.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

function entryId(item: JsonObject): string {
  return String(item.Id ?? item.id ?? item.EntryNumber ?? JSON.stringify(item).slice(0, 120))
}

function entryMarker(item: JsonObject): string {
  return String(item.DateUpdated ?? item.DateSubmitted ?? item.Modified ?? item.Updated ?? JSON.stringify(item))
}

async function pollEntries(store: PollingStore, items: JsonObject[]): Promise<JsonObject[]> {
  const previous = objectValue(await store.get('entries')) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const id = entryId(item)
    const marker = entryMarker(item)
    next[id] = marker
    if (previous[id] !== undefined && previous[id] !== marker) {
      changed.push({ ...item, _dedupe_key: `cognito:odata:${id}:${marker}` })
    }
  }
  await store.put('entries', next)
  return changed
}

const odataEntryChangedTrigger = createTrigger({
  name: 'odata_entry_changed',
  displayName: 'OData Entry Changed',
  description: 'Poll a Cognito Forms OData entry view and emit entries that changed after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    odataUrl: Property.ShortText({ displayName: 'OData URL', required: true }),
    select: Property.ShortText({ displayName: '$select', required: false }),
    filter: Property.LongText({ displayName: '$filter', required: false }),
    top: Property.Number({ displayName: '$top', required: false, defaultValue: 50 }),
  },
  sampleData: { Id: 'entry-1', Name: 'Ada Lovelace', DateSubmitted: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('entries', {})
  },
  async onDisable(context) {
    await context.store.delete('entries')
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { odataUrl: string }
    const response = await fetch(odataUrl(props.odataUrl, cleanBody({
      $select: props.select,
      $filter: props.filter,
      $top: props.top ?? 50,
    })).toString(), { headers: { Accept: 'application/json' } })
    const body = await readBody(response)
    if (!response.ok) throw new Error(`Cognito Forms OData polling failed (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
    return pollEntries(context.store, odataItems(body))
  },
})

export const cognitoForms = createPiece({
  displayName: 'Cognito Forms',
  description: 'Build forms and automate form entries, files, generated documents, OData feeds, and JSON webhooks',
  logoUrl: 'https://cdn.activepieces.com/pieces/cognito-forms.png',
  authors: [],
  categories: [PieceCategory.FORMS_AND_SURVEYS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Cognito Forms API key with the required form and entry scopes.',
    required: true,
  }),
  actions: [
    listFormsAction,
    getFormSchemaAction,
    setPublicLinkAvailabilityAction,
    createEntryAction,
    getEntryAction,
    updateEntryAction,
    deleteEntryAction,
    importEntriesAction,
    getImportStatusAction,
    uploadFileAction,
    getFileAction,
    getDocumentAction,
    queryODataViewAction,
    customApiCallAction,
  ],
  triggers: [
    entryWebhookReceivedTrigger,
    odataEntryChangedTrigger,
  ],
})
