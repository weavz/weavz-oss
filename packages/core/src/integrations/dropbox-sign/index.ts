import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { legacySecretTextValue, oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type DropboxSignRequestOptions = {
  method?: string
  queryParams?: JsonObject
  headers?: Record<string, string>
  body?: BodyInit
  accept?: string
  timeoutMs?: number
  followRedirects?: boolean
}

class DropboxSignApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'DropboxSignApiError'
  }
}

const API_ORIGIN = 'https://api.hellosign.com'
const BASE_URL = `${API_ORIGIN}/v3`
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'] as const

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
    return `Bearer ${oauthAccessToken(auth, 'Dropbox Sign OAuth access token')}`
  }
  const apiKey = legacySecretTextValue(auth)
  if (!apiKey) throw new Error('Dropbox Sign API key is required.')
  if (/^(Basic|Bearer)\s+/i.test(apiKey)) return apiKey
  return `Basic ${btoa(`${apiKey}:`)}`
}

function apiKeyForEventHash(auth: unknown): string | undefined {
  const apiKey = legacySecretTextValue(auth)
  if (!apiKey || /^(Basic|Bearer)\s+/i.test(apiKey)) return undefined
  return apiKey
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
  if (!value) throw new Error('Dropbox Sign API URL is required.')

  let url: URL
  if (/^https?:\/\//i.test(value)) {
    url = new URL(value)
    if (url.origin !== API_ORIGIN) throw new Error('Dropbox Sign custom API calls must stay on https://api.hellosign.com.')
  } else if (value.startsWith('/v3/')) {
    url = new URL(`${API_ORIGIN}${value}`)
  } else {
    const normalizedPath = value.startsWith('/') ? value : `/${value}`
    url = new URL(`${BASE_URL}${normalizedPath}`)
  }
  if (!url.pathname.startsWith('/v3/')) throw new Error('Dropbox Sign custom API calls must stay under /v3/.')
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
  if (remaining <= 0) throw new Error('Too many Dropbox Sign redirects.')
  const location = response.headers.get('location')
  if (!location) return response
  const nextUrl = new URL(location, url)
  if (nextUrl.origin !== API_ORIGIN) throw new Error('Dropbox Sign redirect left https://api.hellosign.com.')
  const nextInit = { ...init }
  if (response.status === 303) {
    nextInit.method = 'GET'
    delete nextInit.body
  }
  return fetchWithScopedRedirects(nextUrl, nextInit, followRedirects, remaining - 1)
}

async function dropboxSignRequest(auth: unknown, path: string, options: DropboxSignRequestOptions = {}): Promise<Response> {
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

async function dropboxSignJson(auth: unknown, path: string, options: DropboxSignRequestOptions = {}): Promise<unknown> {
  const response = await dropboxSignRequest(auth, path, {
    ...options,
    accept: options.accept ?? 'application/json',
  })
  const body = await readBody(response)
  if (!response.ok) {
    throw new DropboxSignApiError(`Dropbox Sign API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`, response.status, body)
  }
  return body ?? { success: true }
}

function appendFormValue(form: FormData, key: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return
  if (Array.isArray(value)) {
    value.forEach((item, index) => appendFormValue(form, `${key}[${index}]`, item))
    return
  }
  if (isJsonObject(value)) {
    for (const [childKey, childValue] of Object.entries(value)) {
      appendFormValue(form, `${key}[${childKey}]`, childValue)
    }
    return
  }
  if (typeof value === 'boolean') {
    form.append(key, value ? '1' : '0')
    return
  }
  form.append(key, String(value))
}

function formBody(body: JsonObject): FormData {
  const form = new FormData()
  for (const [key, value] of Object.entries(cleanBody(body))) appendFormValue(form, key, value)
  return form
}

function asStringRecord(value?: JsonObject): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (entry === undefined || entry === null) continue
    headers[key] = typeof entry === 'object' ? JSON.stringify(entry) : String(entry)
  }
  return headers
}

async function makeBody(bodyType: string, body: unknown, headers: Record<string, string>): Promise<BodyInit | undefined> {
  const normalized = String(bodyType || 'none')
  if (normalized === 'none') return undefined
  const data = isJsonObject(body) && 'data' in body ? body.data : body
  if (normalized === 'json') {
    headers['Content-Type'] = headers['Content-Type'] ?? headers['content-type'] ?? 'application/json'
    return JSON.stringify(data ?? {})
  }
  if (normalized === 'raw') return typeof data === 'string' ? data : JSON.stringify(data ?? '')
  if (normalized === 'form_data') return formBody(isJsonObject(data) ? data : {})
  throw new Error(`Unsupported body type: ${normalized}`)
}

function contentTypeExtension(contentType: string | null, fallback: 'pdf' | 'zip' | 'bin' = 'bin'): string {
  const normalized = (contentType || '').split(';')[0].trim().toLowerCase()
  if (normalized === 'application/pdf') return 'pdf'
  if (normalized === 'application/zip') return 'zip'
  if (normalized === 'application/json') return 'json'
  if (normalized === 'text/plain') return 'txt'
  return fallback
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function jsonRequestOptions(method: string, body?: unknown, queryParams?: JsonObject): DropboxSignRequestOptions {
  return {
    method,
    queryParams,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(isJsonObject(body) ? cleanBody(body) : body ?? {}),
  }
}

function formRequestOptions(method: string, body: JsonObject): DropboxSignRequestOptions {
  return { method, body: formBody(body) }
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

function webhookBody(context: any): JsonObject {
  const parsed = parseWebhookPayloadBody(context.payload?.body ?? context.payload)
  return objectValue(parsed) ?? {}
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

async function verifyEventHash(apiKey: string | undefined, body: JsonObject): Promise<boolean | undefined> {
  if (!apiKey) return undefined
  const eventHash = nestedString(body, ['event', 'event_hash'])
  const eventTime = nestedString(body, ['event', 'event_time'])
  const eventType = nestedString(body, ['event', 'event_type'])
  if (!eventHash || !eventTime || !eventType) return false
  const expected = await hmacSha256Hex(apiKey, `${eventTime}${eventType}`)
  return timingSafeEqual(expected.toLowerCase(), eventHash.toLowerCase())
}

function eventType(body: JsonObject): string {
  return nestedString(body, ['event', 'event_type']) ?? 'dropbox_sign.event'
}

function signatureRequestId(body: JsonObject): string | undefined {
  return nestedString(body, ['signature_request', 'signature_request_id']) ?? nestedString(body, ['event', 'event_metadata', 'related_signature_id'])
}

function callbackType(body: JsonObject): string {
  return nestedString(body, ['event', 'event_metadata', 'reported_for_app_id']) ? 'app_callback' : 'account_callback'
}

function eventMatches(body: JsonObject, filters?: unknown[]): boolean {
  if (!filters?.length) return true
  const value = eventType(body)
  return filters.map(String).filter(Boolean).some((filter) => filter.endsWith('*') ? value.startsWith(filter.slice(0, -1)) : value === filter)
}

function dedupeKey(body: JsonObject): string {
  return [
    eventType(body),
    signatureRequestId(body) ?? nestedString(body, ['event', 'event_metadata', 'related_signature_id']) ?? 'signature_request',
    nestedString(body, ['event', 'event_time']) ?? 'event',
  ].join(':')
}

const listSignatureRequestsAction = createAction({
  name: 'list_signature_requests',
  displayName: 'List Signature Requests',
  description: 'List signature requests for the connected Dropbox Sign account.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search by title or signer email.', required: false }),
  },
  async run(context) {
    const { page, pageSize, query } = context.propsValue as { page?: number; pageSize?: number; query?: string }
    return dropboxSignJson(context.auth, '/signature_request/list', {
      queryParams: {
        page: page ?? 1,
        page_size: pageSize ?? 20,
        query,
      },
    })
  },
})

const getSignatureRequestAction = createAction({
  name: 'get_signature_request',
  displayName: 'Get Signature Request',
  description: 'Get details and current status of a signature request.',
  requireAuth: true,
  props: {
    signatureRequestId: Property.ShortText({ displayName: 'Signature Request ID', required: true }),
  },
  async run(context) {
    const { signatureRequestId } = context.propsValue as { signatureRequestId: string }
    return dropboxSignJson(context.auth, `/signature_request/${encodeSegment(signatureRequestId)}`)
  },
})

const sendSignatureRequestAction = createAction({
  name: 'send_signature_request',
  displayName: 'Send Signature Request',
  description: 'Create and send a Dropbox Sign signature request from a public file URL.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', description: 'Email subject line.', required: false }),
    message: Property.LongText({ displayName: 'Message', description: 'Message for signers.', required: false }),
    signerEmail: Property.ShortText({ displayName: 'Signer Email', required: true }),
    signerName: Property.ShortText({ displayName: 'Signer Name', required: true }),
    fileUrl: Property.ShortText({ displayName: 'File URL', description: 'Public URL of the document to sign.', required: true }),
    testMode: Property.Checkbox({ displayName: 'Test Mode', description: 'Send in test mode.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      title: string
      subject?: string
      message?: string
      signerEmail: string
      signerName: string
      fileUrl: string
      testMode?: boolean
    }
    return dropboxSignJson(context.auth, '/signature_request/send', formRequestOptions('POST', {
      title: props.title,
      subject: props.subject,
      message: props.message,
      signers: [{ email_address: props.signerEmail, name: props.signerName }],
      file_urls: [props.fileUrl],
      test_mode: props.testMode ? 1 : 0,
    }))
  },
})

const sendWithTemplateAction = createAction({
  name: 'send_with_template',
  displayName: 'Send With Template',
  description: 'Create and send a Dropbox Sign signature request from one or more templates.',
  requireAuth: true,
  props: {
    templateIds: Property.Json({ displayName: 'Template IDs', description: 'Array of template IDs.', required: true }),
    signers: Property.Json({ displayName: 'Signers', description: 'Array of signer objects accepted by Dropbox Sign.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    message: Property.LongText({ displayName: 'Message', required: false }),
    ccs: Property.Json({ displayName: 'CCs', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    testMode: Property.Checkbox({ displayName: 'Test Mode', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return dropboxSignJson(context.auth, '/signature_request/send_with_template', formRequestOptions('POST', {
      template_ids: props.templateIds,
      signers: props.signers,
      title: props.title,
      subject: props.subject,
      message: props.message,
      ccs: props.ccs,
      custom_fields: props.customFields,
      metadata: props.metadata,
      test_mode: props.testMode ? 1 : 0,
    }))
  },
})

const updateSignatureRequestAction = createAction({
  name: 'update_signature_request',
  displayName: 'Update Signature Request',
  description: 'Update signer details for an in-flight Dropbox Sign signature request.',
  requireAuth: true,
  props: {
    signatureRequestId: Property.ShortText({ displayName: 'Signature Request ID', required: true }),
    signers: Property.Json({ displayName: 'Signers', description: 'Array of signer update objects accepted by Dropbox Sign.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { signatureRequestId: string; signers: unknown }
    return dropboxSignJson(context.auth, `/signature_request/update/${encodeSegment(props.signatureRequestId)}`, formRequestOptions('POST', {
      signers: props.signers,
    }))
  },
})

const cancelSignatureRequestAction = createAction({
  name: 'cancel_signature_request',
  displayName: 'Cancel Signature Request',
  description: 'Cancel an existing signature request by exact ID.',
  requireAuth: true,
  props: {
    signatureRequestId: Property.ShortText({ displayName: 'Signature Request ID', required: true }),
    confirmCancel: Property.Checkbox({ displayName: 'Confirm Cancel', required: true, defaultValue: false }),
  },
  async run(context) {
    const { signatureRequestId, confirmCancel } = context.propsValue as { signatureRequestId: string; confirmCancel?: boolean }
    if (confirmCancel !== true) throw new Error('Confirm Cancel must be checked before canceling a Dropbox Sign signature request.')
    return dropboxSignJson(context.auth, `/signature_request/cancel/${encodeSegment(signatureRequestId)}`, { method: 'POST' })
  },
})

const downloadFilesAction = createAction({
  name: 'download_files',
  displayName: 'Download Files',
  description: 'Download the current PDF or ZIP files for a Dropbox Sign signature request. This writes the file to Weavz files.',
  requireAuth: true,
  props: {
    signatureRequestId: Property.ShortText({ displayName: 'Signature Request ID', required: true }),
    fileType: Property.StaticDropdown({
      displayName: 'File Type',
      required: false,
      defaultValue: 'pdf',
      options: {
        options: [
          { label: 'PDF', value: 'pdf' },
          { label: 'ZIP', value: 'zip' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as { signatureRequestId: string; fileType?: 'pdf' | 'zip' }
    const fileType = props.fileType || 'pdf'
    const response = await dropboxSignRequest(context.auth, `/signature_request/files/${encodeSegment(props.signatureRequestId)}`, {
      accept: 'application/pdf,application/zip,application/octet-stream,*/*',
      queryParams: { file_type: fileType },
    })
    if (response.status === 409) return { status: 409, message: 'Dropbox Sign is still preparing the files.' }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const message = new TextDecoder().decode(bytes)
      throw new DropboxSignApiError(`Dropbox Sign file download failed (${response.status}): ${message}`, response.status, message)
    }
    const extension = contentTypeExtension(response.headers.get('content-type'), fileType)
    const file = await context.files.write(fileWriteInput(context, `dropbox-sign-${props.signatureRequestId}.${extension}`, bytes))
    return { status: response.status, file }
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Dropbox Sign templates available to the connected account.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; pageSize?: number; accountId?: string }
    return dropboxSignJson(context.auth, '/template/list', {
      queryParams: {
        page: props.page ?? 1,
        page_size: props.pageSize ?? 20,
        account_id: props.accountId,
      },
    })
  },
})

const getTemplateAction = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Get a Dropbox Sign template by ID.',
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
  },
  async run(context) {
    const { templateId } = context.propsValue as { templateId: string }
    return dropboxSignJson(context.auth, `/template/${encodeSegment(templateId)}`)
  },
})

const setAccountCallbackAction = createAction({
  name: 'set_account_callback',
  displayName: 'Set Account Callback',
  description: 'Set the account-level Dropbox Sign callback URL. This updates account webhook delivery settings.',
  requireAuth: true,
  props: {
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { callbackUrl: string; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked before changing the account callback URL.')
    return dropboxSignJson(context.auth, '/account', formRequestOptions('POST', {
      callback_url: props.callbackUrl,
    }))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Dropbox Sign API.',
  requireAuth: true,
  props: {
    url: Property.ShortText({
      displayName: 'URL',
      description: 'Relative path such as /signature_request/list, /v3/signature_request/list, or a https://api.hellosign.com/v3/... URL.',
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
      description: 'Enable for PDF or ZIP responses.',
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
      url: string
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
      throw new Error(`Unsupported Dropbox Sign HTTP method: ${method}`)
    }
    if (method === 'DELETE' && props.confirmDelete !== true) {
      throw new Error('Confirm DELETE must be checked before sending a Dropbox Sign custom DELETE request.')
    }
    const headers = asStringRecord(props.headers)
    const body = await makeBody(String(props.body_type ?? 'none'), props.body, headers)
    const requestHeaders = new Headers(headers)
    requestHeaders.set('Authorization', connectionAuthHeader(context.auth))
    const url = customEndpointUrl(props.url, props.queryParams)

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
          if (props.failsafe) return `Dropbox Sign API error (${response.status}): ${message}`
          throw new DropboxSignApiError(`Dropbox Sign API error (${response.status}): ${message}`, response.status, message)
        }
        const extension = contentTypeExtension(response.headers.get('content-type'))
        const file = await context.files.write(fileWriteInput(context, `dropbox-sign-output.${extension}`, bytes))
        return { status: response.status, headers: responseHeaders, body: file }
      }

      const bodyValue = await readBody(response)
      const result = { status: response.status, headers: responseHeaders, body: bodyValue }
      if (!response.ok) {
        const message = `Dropbox Sign API error (${response.status}): ${typeof bodyValue === 'string' ? bodyValue : JSON.stringify(bodyValue)}`
        if (props.failsafe) return message
        throw new DropboxSignApiError(message, response.status, bodyValue)
      }
      return result
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

const webhookInstructions = `## Setup Instructions

Configure a Dropbox Sign account callback URL to:

\`{{webhookUrl}}\`

Dropbox Sign sends callback data as multipart form data with a \`json\` field and expects an HTTP 200 response containing \`Hello API Event Received\`. This trigger verifies \`event_hash\` with the connected API key when possible.`

function dropboxSignWebhookTrigger(name: string, displayName: string, description: string, defaultEvents: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      instructions: Property.MarkDown({ value: webhookInstructions }),
      events: Property.Array({ displayName: 'Events', description: 'Exact Dropbox Sign event types or prefixes ending in *.', required: false, defaultValue: defaultEvents }),
      signatureRequestId: Property.ShortText({ displayName: 'Signature Request ID', required: false }),
      requireValidEventHash: Property.Checkbox({ displayName: 'Require Valid Event Hash', required: false }),
    },
    sampleData: {
      event: {
        event_type: defaultEvents[0],
        event_time: '1525470811',
        event_hash: 'sample',
        event_metadata: { related_signature_id: 'sig_abc123' },
      },
      signature_request: { signature_request_id: 'sr_abc123', title: 'Sample request' },
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const props = context.propsValue as { events?: unknown[]; signatureRequestId?: string; requireValidEventHash?: boolean }
      const body = webhookBody(context)
      const eventHashValid = await verifyEventHash(apiKeyForEventHash(context.auth), body)
      if (props.requireValidEventHash && eventHashValid !== true) return []
      if (!eventMatches(body, props.events?.length ? props.events : defaultEvents)) return []
      if (props.signatureRequestId && signatureRequestId(body) !== props.signatureRequestId) return []
      return [{
        ...body,
        _callback_type: callbackType(body),
        _dedupe_key: dedupeKey(body),
        ...(eventHashValid !== undefined ? { _event_hash_valid: eventHashValid } : {}),
      }]
    },
  })
}

const signatureRequestCompletedTrigger = dropboxSignWebhookTrigger(
  'signature_request_completed',
  'Signature Request Completed',
  'Receive Dropbox Sign completion events for signature requests.',
  ['signature_request_all_signed'],
)

const signatureRequestDeclinedTrigger = dropboxSignWebhookTrigger(
  'signature_request_declined',
  'Signature Request Declined',
  'Receive Dropbox Sign declined or canceled events for signature requests.',
  ['signature_request_declined', 'signature_request_canceled'],
)

const eventReceivedTrigger = dropboxSignWebhookTrigger(
  'event_received',
  'Event Received',
  'Receive Dropbox Sign account or app callback events.',
  ['signature_request_*'],
)

export const dropboxSign = createPiece({
  displayName: 'Dropbox Sign',
  description: 'Electronic signature and document signing platform formerly known as HelloSign.',
  logoUrl: 'https://weavz.io/integrations/dropbox-sign.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Dropbox Sign API key. The API expects HTTP Basic auth with the API key as the username.',
    required: true,
  }),
  actions: [
    listSignatureRequestsAction,
    getSignatureRequestAction,
    sendSignatureRequestAction,
    sendWithTemplateAction,
    updateSignatureRequestAction,
    cancelSignatureRequestAction,
    downloadFilesAction,
    listTemplatesAction,
    getTemplateAction,
    setAccountCallbackAction,
    customApiCallAction,
  ],
  triggers: [signatureRequestCompletedTrigger, signatureRequestDeclinedTrigger, eventReceivedTrigger],
})
