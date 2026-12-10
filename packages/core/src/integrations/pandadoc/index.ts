import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { legacySecretTextValue, oauthAccessToken } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type PandaDocRequestOptions = {
  method?: string
  queryParams?: JsonObject
  headers?: Record<string, string>
  body?: BodyInit
  accept?: string
  timeoutMs?: number
  followRedirects?: boolean
}

class PandaDocApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'PandaDocApiError'
  }
}

const API_ORIGIN = 'https://api.pandadoc.com'
const BASE_URL = `${API_ORIGIN}/public/v1`
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'] as const

const pandadocOAuth = PieceAuth.OAuth2({
  displayName: 'PandaDoc OAuth2',
  description: 'Connect PandaDoc with the hosted authorization-code flow.',
  required: true,
  authUrl: 'https://app.pandadoc.com/oauth2/authorize',
  tokenUrl: `${API_ORIGIN}/oauth2/access_token`,
  scope: ['read+write'],
})

const pandadocApiKey = PieceAuth.SecretText({
  displayName: 'PandaDoc API Key',
  description: 'PandaDoc API key. The API expects Authorization: API-Key <key>.',
  required: true,
})

function isJsonObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function objectValue(value: unknown): JsonObject | undefined {
  return isJsonObject(value) ? value : undefined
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

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function connectionAuthHeader(auth: unknown): string {
  if (auth && typeof auth === 'object' && ('access_token' in auth || ('props' in auth && isJsonObject((auth as JsonObject).props) && 'access_token' in ((auth as JsonObject).props as JsonObject)))) {
    return `Bearer ${oauthAccessToken(auth, 'PandaDoc OAuth access token')}`
  }
  const apiKey = legacySecretTextValue(auth)
  if (!apiKey) throw new Error('PandaDoc API key or OAuth access token is required.')
  if (/^(API-Key|Bearer)\s+/i.test(apiKey)) return apiKey
  return `API-Key ${apiKey}`
}

function valueToQueryParam(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQueryParams(url: URL, queryParams?: JsonObject): void {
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

function endpointUrl(path: string, queryParams?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${BASE_URL}${normalizedPath}`)
  appendQueryParams(url, queryParams)
  return url
}

function customEndpointUrl(rawUrl: string, queryParams?: JsonObject): URL {
  const value = rawUrl.trim()
  if (!value) throw new Error('PandaDoc API URL is required.')

  let url: URL
  if (/^https?:\/\//i.test(value)) {
    url = new URL(value)
    if (url.origin !== API_ORIGIN) throw new Error('PandaDoc custom API calls must stay on https://api.pandadoc.com.')
  } else if (value.startsWith('/public/')) {
    url = new URL(`${API_ORIGIN}${value}`)
  } else {
    const normalizedPath = value.startsWith('/') ? value : `/${value}`
    url = new URL(`${BASE_URL}${normalizedPath}`)
  }

  if (!url.pathname.startsWith('/public/')) {
    throw new Error('PandaDoc custom API calls must stay under /public/.')
  }
  appendQueryParams(url, queryParams)
  return url
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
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

async function fetchWithScopedRedirects(
  url: URL,
  init: RequestInit,
  followRedirects: boolean,
  remaining = 5,
): Promise<Response> {
  const response = await fetch(url.toString(), { ...init, redirect: 'manual' })
  if (!followRedirects || ![301, 302, 303, 307, 308].includes(response.status)) return response
  if (remaining <= 0) throw new Error('Too many PandaDoc redirects.')
  const location = response.headers.get('location')
  if (!location) return response
  const nextUrl = new URL(location, url)
  if (nextUrl.origin !== API_ORIGIN) throw new Error('PandaDoc redirect left https://api.pandadoc.com.')
  const nextInit = { ...init }
  if (response.status === 303) {
    nextInit.method = 'GET'
    delete nextInit.body
  }
  return fetchWithScopedRedirects(nextUrl, nextInit, followRedirects, remaining - 1)
}

async function pandadocRequest(auth: unknown, path: string, options: PandaDocRequestOptions = {}): Promise<Response> {
  const url = endpointUrl(path, options.queryParams)
  const headers = new Headers(options.headers)
  headers.set('Authorization', connectionAuthHeader(auth))
  if (options.accept) headers.set('Accept', options.accept)

  const controller = options.timeoutMs && options.timeoutMs > 0 ? new AbortController() : undefined
  const timeout = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : undefined
  try {
    return await fetchWithScopedRedirects(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      signal: controller?.signal,
    }, Boolean(options.followRedirects))
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

async function pandadocJson(auth: unknown, path: string, options: PandaDocRequestOptions = {}): Promise<unknown> {
  const response = await pandadocRequest(auth, path, {
    ...options,
    accept: options.accept ?? 'application/json',
  })
  const body = await readBody(response)
  if (!response.ok) {
    throw new PandaDocApiError(`PandaDoc API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`, response.status, body)
  }
  return body ?? { success: true }
}

function asStringRecord(value?: JsonObject): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (entry === undefined || entry === null) continue
    headers[key] = typeof entry === 'object' ? JSON.stringify(entry) : String(entry)
  }
  return headers
}

function unwrapDynamicUrl(value: unknown): string {
  if (typeof value === 'string') return value
  if (isJsonObject(value) && typeof value.url === 'string') return value.url
  throw new Error('URL is required.')
}

async function fileBlobFromValue(file: unknown): Promise<{ blob: Blob; filename: string }> {
  const resolved = await resolveFileInput(file)
  return {
    blob: new Blob([resolved.bytes], { type: resolved.mimeType }),
    filename: resolved.filename || 'file',
  }
}

async function makeBody(bodyType: string, body: unknown, headers: Record<string, string>): Promise<BodyInit | undefined> {
  const normalized = String(bodyType || 'none')
  if (normalized === 'none') return undefined
  const data = isJsonObject(body) && 'data' in body ? body.data : body
  if (normalized === 'json') {
    headers['Content-Type'] = headers['Content-Type'] ?? headers['content-type'] ?? 'application/json'
    return JSON.stringify(data ?? {})
  }
  if (normalized === 'raw') {
    return typeof data === 'string' ? data : JSON.stringify(data ?? '')
  }
  if (normalized === 'form_data') {
    const form = new FormData()
    for (const field of Array.isArray(data) ? data : []) {
      if (!isJsonObject(field)) continue
      const fieldName = typeof field.fieldName === 'string' ? field.fieldName : ''
      if (!fieldName) continue
      if (field.fieldType === 'file') {
        const { blob, filename } = await fileBlobFromValue(field.fileFieldValue)
        form.append(fieldName, blob, filename)
      } else {
        form.append(fieldName, field.textFieldValue === undefined || field.textFieldValue === null ? '' : String(field.textFieldValue))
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
  return 'bin'
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function jsonRequestOptions(method: string, body?: unknown, queryParams?: JsonObject): PandaDocRequestOptions {
  return {
    method,
    queryParams,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(isJsonObject(body) ? cleanBody(body) : body ?? {}),
  }
}

function booleanAsString(value: unknown): string | undefined {
  return typeof value === 'boolean' ? String(value) : valueToQueryParam(value)
}

function parseWebhookPayloadBody(body: unknown): unknown {
  if (typeof body === 'string') {
    try {
      return JSON.parse(body)
    } catch {
      return body
    }
  }
  if (isJsonObject(body) && typeof body.json === 'string') {
    try {
      return JSON.parse(body.json)
    } catch {
      return body
    }
  }
  return body
}

function webhookEvents(context: any): JsonObject[] {
  const parsed = parseWebhookPayloadBody(context.payload?.body ?? context.payload)
  if (Array.isArray(parsed)) return parsed.filter(isJsonObject)
  if (isJsonObject(parsed)) return [parsed]
  return []
}

function rawWebhookBody(context: any, events: JsonObject[]): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  const body = context.payload?.body
  if (typeof body === 'string') return body
  return JSON.stringify(events)
}

function queryParam(context: any, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const source of [context.payload?.queryParams, context.payload?.query]) {
    if (!isJsonObject(source)) continue
    for (const [key, value] of Object.entries(source)) {
      if (key.toLowerCase() === lower && hasValue(value)) return String(value)
    }
  }
  return undefined
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i += 1) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return bytesToHex(new Uint8Array(signature))
}

async function verifyPandaDocSignature(sharedKey: string | undefined, receivedSignature: string | undefined, rawBody: string): Promise<boolean | undefined> {
  if (!sharedKey) return undefined
  if (!receivedSignature) return false
  const expected = await hmacSha256Hex(sharedKey, rawBody)
  return timingSafeEqual(expected.toLowerCase(), receivedSignature.toLowerCase())
}

function nestedString(source: unknown, path: string[]): string | undefined {
  let current: unknown = source
  for (const key of path) {
    const object = objectValue(current)
    if (!object) return undefined
    current = object[key]
  }
  return hasValue(current) ? String(current) : undefined
}

function eventName(event: JsonObject): string {
  return String(event.event ?? event.event_type ?? nestedString(event, ['data', 'event']) ?? 'pandadoc.event')
}

function documentId(event: JsonObject): string | undefined {
  return nestedString(event, ['data', 'id']) ?? nestedString(event, ['data', 'document', 'id']) ?? String(event.document_id ?? event.id ?? '')
}

function eventStatus(event: JsonObject): string | undefined {
  return nestedString(event, ['data', 'status']) ?? String(event.status ?? '')
}

function eventMatchesFilter(event: JsonObject, filters?: unknown[]): boolean {
  const eventValue = eventName(event)
  if (!filters?.length) return true
  return filters.map(String).filter(Boolean).some((filter) => {
    if (filter.endsWith('*')) return eventValue.startsWith(filter.slice(0, -1))
    return eventValue === filter || eventStatus(event) === filter
  })
}

function eventDedupeKey(event: JsonObject): string {
  const data = objectValue(event.data) ?? {}
  return [
    eventName(event),
    documentId(event) || data.uuid || data.document_id || 'document',
    eventStatus(event) || data.date_modified || data.updated_at || 'event',
  ].join(':')
}

async function filteredWebhookEvents(context: any, defaultEvents?: string[]): Promise<JsonObject[]> {
  const props = context.propsValue as {
    events?: unknown[]
    documentId?: string
    sharedKey?: string
    requireValidSignature?: boolean
  }
  const events = webhookEvents(context)
  const signatureVerified = await verifyPandaDocSignature(
    props.sharedKey,
    queryParam(context, 'signature'),
    rawWebhookBody(context, events),
  )
  if (props.requireValidSignature && signatureVerified !== true) return []
  const filters = props.events?.length ? props.events : defaultEvents
  return events
    .filter((event) => eventMatchesFilter(event, filters))
    .filter((event) => !props.documentId || documentId(event) === props.documentId)
    .map((event) => ({
      ...event,
      _dedupe_key: eventDedupeKey(event),
      ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
    }))
}

const createDocumentFromTemplateAction = createAction({
  name: 'createDocumentFromTemplate',
  displayName: 'Create Document From Template',
  description: 'Create a PandaDoc document from a template.',
  requireAuth: true,
  props: {
    template_uuid: Property.ShortText({ displayName: 'Template ID', required: true }),
    name: Property.ShortText({ displayName: 'Document Name', required: true }),
    recipients: Property.Json({ displayName: 'Recipients', description: 'Recipient array accepted by PandaDoc.', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: false }),
    tokens: Property.Json({ displayName: 'Tokens', required: false }),
    folder_uuid: Property.ShortText({ displayName: 'Folder ID', required: false }),
    tags: Property.Json({ displayName: 'Tags', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pandadocJson(context.auth, '/documents', jsonRequestOptions('POST', {
      name: props.name,
      template_uuid: props.template_uuid,
      recipients: props.recipients,
      fields: props.fields,
      tokens: props.tokens,
      folder_uuid: props.folder_uuid,
      tags: props.tags,
      metadata: props.metadata,
    }))
  },
})

const createAttachmentAction = createAction({
  name: 'createAttachment',
  displayName: 'Create Attachment',
  description: 'Attach a file reference to a PandaDoc document.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
    source: Property.ShortText({ displayName: 'Source URL', description: 'Public URL of the attachment file.', required: true }),
    name: Property.ShortText({ displayName: 'Attachment Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { document_id: string; source: string; name?: string }
    return pandadocJson(context.auth, `/documents/${encodeSegment(props.document_id)}/attachments`, jsonRequestOptions('POST', {
      source: props.source,
      name: props.name,
    }))
  },
})

const createOrUpdateContactAction = createAction({
  name: 'createOrUpdateContact',
  displayName: 'Create Or Update Contact',
  description: 'Create a PandaDoc contact or update one by contact ID.',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({ displayName: 'Contact ID', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    job_title: Property.ShortText({ displayName: 'Job Title', required: false }),
    custom_job_title: Property.ShortText({ displayName: 'Custom Job Title', required: false }),
    industry: Property.ShortText({ displayName: 'Industry', required: false }),
    custom_industry: Property.ShortText({ displayName: 'Custom Industry', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    custom_country: Property.ShortText({ displayName: 'Custom Country', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    custom_state: Property.ShortText({ displayName: 'Custom State', required: false }),
    street_address: Property.ShortText({ displayName: 'Street Address', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    postal_code: Property.ShortText({ displayName: 'Postal Code', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = cleanBody({
      email: props.email,
      first_name: props.first_name,
      last_name: props.last_name,
      company: props.company,
      job_title: props.custom_job_title || props.job_title,
      industry: props.custom_industry || props.industry,
      phone: props.phone,
      country: props.custom_country || props.country,
      state: props.custom_state || props.state,
      street_address: props.street_address,
      city: props.city,
      postal_code: props.postal_code,
    })
    const contactId = String(props.contact_id ?? '').trim()
    return pandadocJson(context.auth, contactId ? `/contacts/${encodeSegment(contactId)}` : '/contacts', jsonRequestOptions(contactId ? 'PATCH' : 'POST', body))
  },
})

const findDocumentAction = createAction({
  name: 'findDocument',
  displayName: 'Find Document',
  description: 'Find PandaDoc documents by ID or search filters.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Search Query', required: false }),
    id: Property.ShortText({ displayName: 'Document ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    status__ne: Property.ShortText({ displayName: 'Status Not Equal', required: false }),
    template_id: Property.ShortText({ displayName: 'Template ID', required: false }),
    form_id: Property.ShortText({ displayName: 'Form ID', required: false }),
    folder_uuid: Property.ShortText({ displayName: 'Folder ID', required: false }),
    contact_id: Property.ShortText({ displayName: 'Contact ID', required: false }),
    membership_id: Property.ShortText({ displayName: 'Membership ID', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    custom_tag: Property.ShortText({ displayName: 'Custom Tag', required: false }),
    created_from: Property.ShortText({ displayName: 'Created From', description: 'ISO timestamp.', required: false }),
    created_to: Property.ShortText({ displayName: 'Created To', description: 'ISO timestamp.', required: false }),
    completed_from: Property.ShortText({ displayName: 'Completed From', description: 'ISO timestamp.', required: false }),
    completed_to: Property.ShortText({ displayName: 'Completed To', description: 'ISO timestamp.', required: false }),
    modified_from: Property.ShortText({ displayName: 'Modified From', description: 'ISO timestamp.', required: false }),
    modified_to: Property.ShortText({ displayName: 'Modified To', description: 'ISO timestamp.', required: false }),
    deleted: Property.Checkbox({ displayName: 'Include Deleted', required: false, defaultValue: false }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    order_by: Property.ShortText({ displayName: 'Order By', required: false }),
    metadata: Property.Json({ displayName: 'Metadata Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (hasValue(props.id)) return pandadocJson(context.auth, `/documents/${encodeSegment(props.id)}`)
    return pandadocJson(context.auth, '/documents', {
      queryParams: cleanBody({
        q: props.q,
        status: props.status,
        status__ne: props.status__ne,
        template_id: props.template_id,
        form_id: props.form_id,
        folder_uuid: props.folder_uuid,
        contact_id: props.contact_id,
        membership_id: props.membership_id,
        tag: props.custom_tag || props.tag,
        created_from: props.created_from,
        created_to: props.created_to,
        completed_from: props.completed_from,
        completed_to: props.completed_to,
        modified_from: props.modified_from,
        modified_to: props.modified_to,
        deleted: booleanAsString(props.deleted),
        count: props.count ?? 10,
        page: props.page ?? 1,
        order_by: props.order_by,
        metadata: props.metadata,
      }),
    })
  },
})

const getDocumentAttachmentsAction = createAction({
  name: 'getDocumentAttachments',
  displayName: 'Get Document Attachment',
  description: 'Get one PandaDoc document attachment by ID.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
    attachment_id: Property.ShortText({ displayName: 'Attachment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { document_id: string; attachment_id: string }
    return pandadocJson(context.auth, `/documents/${encodeSegment(props.document_id)}/attachments/${encodeSegment(props.attachment_id)}`)
  },
})

const getDocumentDetailsAction = createAction({
  name: 'getDocumentDetails',
  displayName: 'Get Document Details',
  description: 'Get detailed PandaDoc document data.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { document_id: string }
    return pandadocJson(context.auth, `/documents/${encodeSegment(props.document_id)}/details`)
  },
})

const downloadDocumentAction = createAction({
  name: 'downloadDocument',
  displayName: 'Download Document',
  description: 'Download a PandaDoc document PDF or completed document package. This writes the file to Weavz files.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
    separate_files: Property.Checkbox({ displayName: 'Separate Files', required: false, defaultValue: false }),
    watermark_text: Property.ShortText({ displayName: 'Watermark Text', required: false }),
    custom_watermark_text: Property.ShortText({ displayName: 'Custom Watermark Text', required: false }),
    watermark_color: Property.ShortText({ displayName: 'Watermark Color', required: false }),
    custom_watermark_color: Property.ShortText({ displayName: 'Custom Watermark Color', required: false }),
    watermark_font_size: Property.Number({ displayName: 'Watermark Font Size', required: false }),
    watermark_opacity: Property.Number({ displayName: 'Watermark Opacity', required: false }),
    completed_document: Property.Checkbox({
      displayName: 'Use Completed Document Endpoint',
      description: 'Use the protected completed-document endpoint. The document must already be completed.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const id = String(props.document_id)
    const path = props.completed_document
      ? `/documents/${encodeSegment(id)}/download-protected`
      : `/documents/${encodeSegment(id)}/download`
    const response = await pandadocRequest(context.auth, path, {
      accept: 'application/pdf,application/zip,application/octet-stream,*/*',
      queryParams: cleanBody({
        separate_files: booleanAsString(props.separate_files),
        watermark_text: props.custom_watermark_text || props.watermark_text,
        watermark_color: props.custom_watermark_color || props.watermark_color,
        watermark_font_size: props.watermark_font_size,
        watermark_opacity: props.watermark_opacity,
      }),
    })
    if (response.status === 202) {
      return { status: 202, retryAfter: response.headers.get('retry-after') ?? undefined }
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const message = new TextDecoder().decode(bytes)
      throw new PandaDocApiError(`PandaDoc document download failed (${response.status}): ${message}`, response.status, message)
    }
    const extension = contentTypeExtension(response.headers.get('content-type'))
    const fileName = `pandadoc-${id}.${extension}`
    const file = await context.files.write(fileWriteInput(context, fileName, bytes))
    return { status: response.status, file }
  },
})

const sendDocumentAction = createAction({
  name: 'sendDocument',
  displayName: 'Send Document',
  description: 'Send a PandaDoc document to recipients.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
    subject: Property.ShortText({ displayName: 'Email Subject', required: false }),
    message: Property.LongText({ displayName: 'Email Message', required: false }),
    silent: Property.Checkbox({ displayName: 'Silent', required: false, defaultValue: false }),
    sender: Property.Json({ displayName: 'Sender', required: false }),
    forwarding_settings: Property.Json({ displayName: 'Forwarding Settings', required: false }),
    reply_to: Property.ShortText({ displayName: 'Reply To', required: false }),
    selected_approvers: Property.Json({ displayName: 'Selected Approvers', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pandadocJson(context.auth, `/documents/${encodeSegment(props.document_id)}/send`, jsonRequestOptions('POST', {
      subject: props.subject,
      message: props.message,
      silent: props.silent,
      sender: props.sender,
      forwarding_settings: props.forwarding_settings,
      reply_to: props.reply_to,
      selected_approvers: props.selected_approvers,
    }))
  },
})

const createDocumentSessionAction = createAction({
  name: 'createDocumentSession',
  displayName: 'Create Document Session',
  description: 'Create an embedded PandaDoc session for document viewing, editing, or signing.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
    recipient: Property.ShortText({ displayName: 'Recipient Email', required: false }),
    lifetime: Property.Number({ displayName: 'Lifetime Seconds', required: false }),
    metadata: Property.Json({ displayName: 'Additional Session Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pandadocJson(context.auth, `/documents/${encodeSegment(props.document_id)}/session`, jsonRequestOptions('POST', {
      ...objectValue(props.metadata),
      recipient: props.recipient,
      lifetime: props.lifetime,
    }))
  },
})

const listTemplatesAction = createAction({
  name: 'listTemplates',
  displayName: 'List Templates',
  description: 'List PandaDoc templates.',
  requireAuth: true,
  props: {
    q: Property.ShortText({ displayName: 'Search Query', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    folder_uuid: Property.ShortText({ displayName: 'Folder ID', required: false }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pandadocJson(context.auth, '/templates', {
      queryParams: cleanBody({
        q: props.q,
        tag: props.tag,
        folder_uuid: props.folder_uuid,
        count: props.count ?? 10,
        page: props.page ?? 1,
      }),
    })
  },
})

const getTemplateDetailsAction = createAction({
  name: 'getTemplateDetails',
  displayName: 'Get Template Details',
  description: 'Get detailed PandaDoc template data.',
  requireAuth: true,
  props: {
    template_id: Property.ShortText({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { template_id: string }
    return pandadocJson(context.auth, `/templates/${encodeSegment(props.template_id)}/details`)
  },
})

const listWebhookEventsAction = createAction({
  name: 'listWebhookEvents',
  displayName: 'List Webhook Events',
  description: 'List recent PandaDoc webhook delivery events for monitoring and debugging.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    since: Property.ShortText({ displayName: 'Since', description: 'ISO timestamp.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'ISO timestamp.', required: false }),
    type: Property.Array({ displayName: 'Event Types', required: false }),
    http_status_code: Property.Array({ displayName: 'HTTP Status Codes', required: false }),
    error: Property.Array({ displayName: 'Errors', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pandadocJson(context.auth, '/webhook-events', {
      queryParams: cleanBody({
        count: props.count ?? 10,
        page: props.page ?? 1,
        since: props.since,
        to: props.to,
        type: props.type,
        http_status_code: props.http_status_code,
        error: props.error,
      }),
    })
  },
})

const deleteDocumentAction = createAction({
  name: 'deleteDocument',
  displayName: 'Delete Document',
  description: 'Delete a PandaDoc document by exact ID.',
  requireAuth: true,
  props: {
    document_id: Property.ShortText({ displayName: 'Document ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { document_id: string; confirmDelete?: boolean }
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a PandaDoc document.')
    return pandadocJson(context.auth, `/documents/${encodeSegment(props.document_id)}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the PandaDoc Public API.',
  requireAuth: true,
  props: {
    url: Property.ShortText({
      displayName: 'URL',
      description: 'Relative path such as /documents, /public/v1/documents, or a https://api.pandadoc.com/public/... URL.',
      required: true,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: CUSTOM_API_METHODS.map((value) => ({ label: value, value })) },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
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
    body: Property.Json({ displayName: 'Body', required: false }),
    response_is_binary: Property.Checkbox({
      displayName: 'Response is Binary ?',
      description: 'Enable for files like PDFs and ZIP archives.',
      required: false,
      defaultValue: false,
    }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
    timeout: Property.Number({ displayName: 'Timeout (in seconds)', required: false }),
    followRedirects: Property.Checkbox({ displayName: 'Follow redirects', required: false, defaultValue: false }),
    confirmDelete: Property.Checkbox({
      displayName: 'Confirm DELETE',
      description: 'Required when the custom request method is DELETE.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      url: string | { url?: string }
      method: string
      headers?: JsonObject
      queryParams?: JsonObject
      body_type?: string
      body?: unknown
      response_is_binary?: boolean
      failsafe?: boolean
      timeout?: number
      followRedirects?: boolean
      confirmDelete?: boolean
    }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) {
      throw new Error(`Unsupported PandaDoc HTTP method: ${method}`)
    }
    if (method === 'DELETE' && props.confirmDelete !== true) {
      throw new Error('Confirm DELETE must be checked before sending a PandaDoc custom DELETE request.')
    }
    const headers = asStringRecord(props.headers)
    const body = await makeBody(String(props.body_type ?? 'none'), props.body, headers)
    const requestHeaders = new Headers(headers)
    requestHeaders.set('Authorization', connectionAuthHeader(context.auth))
    const url = customEndpointUrl(unwrapDynamicUrl(props.url), props.queryParams)

    const controller = props.timeout && props.timeout > 0 ? new AbortController() : undefined
    const timeout = controller ? setTimeout(() => controller.abort(), Number(props.timeout) * 1000) : undefined
    try {
      let response: Response
      try {
        response = await fetchWithScopedRedirects(url, {
          method,
          headers: requestHeaders,
          body: ['GET', 'HEAD'].includes(method) ? undefined : body,
          signal: controller?.signal,
        }, Boolean(props.followRedirects))
      } finally {
        if (timeout) clearTimeout(timeout)
      }

      const responseHeaders = Object.fromEntries(response.headers.entries())
      if (props.response_is_binary) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!response.ok) {
          const message = new TextDecoder().decode(bytes)
          if (props.failsafe) return `PandaDoc API error (${response.status}): ${message}`
          throw new PandaDocApiError(`PandaDoc API error (${response.status}): ${message}`, response.status, message)
        }
        const extension = contentTypeExtension(response.headers.get('content-type'))
        const file = await context.files.write(fileWriteInput(context, `pandadoc-output.${extension}`, bytes))
        return { status: response.status, headers: responseHeaders, body: file }
      }

      const bodyValue = await readBody(response)
      const result = { status: response.status, headers: responseHeaders, body: bodyValue }
      if (!response.ok) {
        const message = `PandaDoc API error (${response.status}): ${typeof bodyValue === 'string' ? bodyValue : JSON.stringify(bodyValue)}`
        if (props.failsafe) return message
        throw new PandaDocApiError(message, response.status, bodyValue)
      }
      return result
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

const webhookInstructions = `## Setup Instructions

Create a PandaDoc webhook subscription in the Developer Dashboard and set the destination URL to:

\`{{webhookUrl}}\`

PandaDoc sends JSON arrays and adds a \`signature\` query parameter. Add the shared key from the Developer Dashboard here to verify the HMAC-SHA256 signature over the raw request body.`

function pandadocWebhookTrigger(name: string, displayName: string, description: string, defaultEvents: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      instructions: Property.MarkDown({ value: webhookInstructions }),
      events: Property.Array({ displayName: 'Events', description: 'Exact PandaDoc event names or prefixes ending in *.', required: false, defaultValue: defaultEvents }),
      documentId: Property.ShortText({ displayName: 'Document ID', required: false }),
      sharedKey: Property.ShortText({ displayName: 'Shared Key', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false }),
    },
    sampleData: [{
      event: defaultEvents[0],
      data: {
        id: 'eHCjisfzWydzJnbqnBbvAj',
        name: 'Sample PandaDoc document',
        status: defaultEvents[0] === 'document_state_changed' ? 'document.sent' : 'document.completed',
      },
    }],
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return filteredWebhookEvents(context, defaultEvents)
    },
  })
}

const documentCompletedTrigger = pandadocWebhookTrigger(
  'documentCompleted',
  'Document Completed',
  'Receive PandaDoc PDF-ready completion events.',
  ['document_completed_pdf_ready'],
)

const documentStateChangedTrigger = pandadocWebhookTrigger(
  'documentStateChanged',
  'Document State Changed',
  'Receive PandaDoc document status-change events.',
  ['document_state_changed'],
)

const documentUpdatedTrigger = pandadocWebhookTrigger(
  'documentUpdated',
  'Document Updated',
  'Receive PandaDoc document-updated webhook events.',
  ['document_updated'],
)

export const pandadoc = createPiece({
  displayName: 'PandaDoc',
  description: 'Create, send, track, and download PandaDoc documents and e-signature workflows.',
  logoUrl: 'https://weavz.io/integrations/pandadoc.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.SALES_AND_CRM],
  auth: [pandadocApiKey, pandadocOAuth],
  actions: [
    createDocumentFromTemplateAction,
    createAttachmentAction,
    createOrUpdateContactAction,
    findDocumentAction,
    getDocumentAttachmentsAction,
    getDocumentDetailsAction,
    downloadDocumentAction,
    sendDocumentAction,
    createDocumentSessionAction,
    listTemplatesAction,
    getTemplateDetailsAction,
    listWebhookEventsAction,
    deleteDocumentAction,
    customApiCallAction,
  ],
  triggers: [documentCompletedTrigger, documentStateChangedTrigger, documentUpdatedTrigger],
})
