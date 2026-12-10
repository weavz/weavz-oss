import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type DocusignAuthInput = {
  props?: {
    clientId?: string
    privateKey?: string
    environment?: string
    impersonatedUserId?: string
    scopes?: string
  }
  clientId?: string
  privateKey?: string
  environment?: string
  impersonatedUserId?: string
  scopes?: string
}

type DocusignAuth = {
  clientId: string
  privateKey: string
  environment: 'demo' | 'www' | 'eu'
  impersonatedUserId: string
  scopes: string
}

type DocusignRequestOptions = {
  method?: string
  queryParams?: JsonObject
  headers?: Record<string, string>
  body?: BodyInit
  accept?: string
  timeoutMs?: number
  followRedirects?: boolean
}

class DocusignApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'DocusignApiError'
  }
}

const ENVIRONMENTS: Array<{ label: string; value: DocusignAuth['environment'] }> = [
  { label: 'Demo / Test', value: 'demo' },
  { label: 'US production', value: 'www' },
  { label: 'EU production', value: 'eu' },
]

const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'] as const

export const docusignAuth = PieceAuth.CustomAuth({
  required: true,
  props: {
    clientId: Property.ShortText({
      displayName: 'Integration key / Client ID',
      description: 'This can be obtained in your developer account from the<https://admindemo.docusign.com/authenticate?goTo=appsAndKeys|Apps and Keys> page. See the https://support.docusign.com/guides/ndse-admin-guide-api-and-keys|Docusign eSignature Admin Guide> for more information.',
      required: true,
    }),
    privateKey: PieceAuth.SecretText({
      displayName: 'RSA private key',
      description: 'This is for the integration key you obtained above and can also be created on the <https://admindemo.docusign.com/authenticate?goTo=appsAndKeys|Apps and Keys> page. You only need the private key, and it can only be copied once. Make sure to retain it for your records.',
      required: true,
    }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: true,
      options: { options: ENVIRONMENTS },
    }),
    impersonatedUserId: Property.ShortText({
      displayName: 'Impersonated user ID',
      description: 'This is a GUID identifying the Docusign user that you will be impersonating with the access token. Your own User ID can be found at the top of the<https://admindemo.docusign.com/authenticate?goTo=appsAndKeys|Apps and Keys> page',
      required: true,
    }),
    scopes: Property.ShortText({
      displayName: 'scopes',
      required: true,
      description: 'Comma-separated list of scopes. These represent the OAuth scopes (permissions) that are being requested. For eSignature REST API methods, use the signature scope. The impersonation scope is implied by the JWT Grant operation and does not need to be included. If the access token will be used for other Docusign APIs, additional scopes may be required; see each API’s <https://developers.docusign.com/docs/esign-rest-api/esign101/auth/|authentication> requirements',
    }),
  },
  validate: async ({ auth, server }) => {
    try {
      await requestAccessToken(getAuth(auth))
      return { valid: true }
    } catch (error) {
      if (
        error instanceof DocusignApiError
        && error.status === 400
        && isJsonObject(error.body)
        && error.body.error === 'consent_required'
      ) {
        const value = getAuth(auth)
        const formattedScopes = splitScopes(value.scopes).join(encodeURI(' '))
        const redirectUri = encodeURIComponent(`${server.publicUrl.replace('/api', '')}/redirect`)
        const consentUrl = `https://${oauthBaseHost(value.environment)}/oauth/auth?response_type=code&scope=${formattedScopes}&client_id=${value.clientId}&redirect_uri=${redirectUri}`
        return {
          valid: false,
          error: `Consent is required, please visit this URL and grant consent: ${consentUrl}`,
        }
      }
      return {
        valid: false,
        error: `Invalid connection: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
})

function getAuth(auth: unknown): DocusignAuth {
  const value = (auth ?? {}) as DocusignAuthInput
  const props = value.props ?? value
  const environment = String(props.environment || 'demo')
  if (!['demo', 'www', 'eu'].includes(environment)) {
    throw new Error('Docusign environment must be demo, www, or eu')
  }
  const clientId = props.clientId?.trim()
  const privateKey = props.privateKey?.replace(/\\n/g, '\n').trim()
  const impersonatedUserId = props.impersonatedUserId?.trim()
  const scopes = props.scopes?.trim()
  if (!clientId || !privateKey || !impersonatedUserId || !scopes) {
    throw new Error('Docusign client ID, RSA private key, impersonated user ID, and scopes are required')
  }
  return {
    clientId,
    privateKey,
    environment: environment as DocusignAuth['environment'],
    impersonatedUserId,
    scopes,
  }
}

function oauthBaseHost(environment: DocusignAuth['environment']): string {
  return environment === 'demo' ? 'account-d.docusign.com' : 'account.docusign.com'
}

function restBaseUrl(auth: DocusignAuth): string {
  return `https://${auth.environment}.docusign.net/restapi`
}

function splitScopes(scopes: string): string[] {
  return scopes.split(',').map(scope => scope.trim()).filter(Boolean)
}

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

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function jsonToBase64Url(value: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)))
}

function derLength(length: number): number[] {
  if (length < 128) return [length]
  const bytes: number[] = []
  let value = length
  while (value > 0) {
    bytes.unshift(value & 0xff)
    value >>= 8
  }
  return [0x80 | bytes.length, ...bytes]
}

function derWrap(tag: number, bytes: Uint8Array): Uint8Array {
  return new Uint8Array([tag, ...derLength(bytes.length), ...bytes])
}

function derSequence(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0)
  const output = new Uint8Array([0x30, ...derLength(length), ...parts.flatMap(part => [...part])])
  return output
}

function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = new Uint8Array([0x02, 0x01, 0x00])
  const rsaEncryptionOid = new Uint8Array([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01])
  const nullParam = new Uint8Array([0x05, 0x00])
  const algorithm = derSequence([rsaEncryptionOid, nullParam])
  return derSequence([version, algorithm, derWrap(0x04, pkcs1)])
}

function pemToPkcs8Bytes(pem: string): Uint8Array {
  const isPkcs1 = pem.includes('BEGIN RSA PRIVATE KEY')
  const body = pem
    .replace(/-----BEGIN (RSA )?PRIVATE KEY-----/g, '')
    .replace(/-----END (RSA )?PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '')
  if (!body) throw new Error('RSA private key must be a PEM private key')
  const der = base64ToBytes(body)
  return isPkcs1 ? pkcs1ToPkcs8(der) : der
}

async function signJwt(auth: DocusignAuth): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const header = { alg: 'RS256', typ: 'JWT' }
  const payload = {
    iss: auth.clientId,
    sub: auth.impersonatedUserId,
    aud: oauthBaseHost(auth.environment),
    iat: now,
    exp: now + 10 * 60,
    scope: splitScopes(auth.scopes).join(' '),
  }

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8Bytes(auth.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const unsignedJwt = `${jsonToBase64Url(header)}.${jsonToBase64Url(payload)}`
  const signature = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    key,
    new TextEncoder().encode(unsignedJwt),
  )
  return `${unsignedJwt}.${bytesToBase64Url(new Uint8Array(signature))}`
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

async function requestAccessToken(auth: DocusignAuth): Promise<string> {
  const assertion = await signJwt(auth)
  const response = await fetch(`https://${oauthBaseHost(auth.environment)}/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  const body = await readBody(response)
  if (!response.ok) {
    throw new DocusignApiError(`Docusign token request failed (${response.status})`, response.status, body)
  }
  if (!isJsonObject(body) || typeof body.access_token !== 'string') {
    throw new Error('Docusign token response did not include an access token')
  }
  return body.access_token
}

function valueToQueryParam(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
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

function endpointUrl(auth: DocusignAuth, path: string, queryParams?: JsonObject): URL {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${restBaseUrl(auth)}${normalizedPath}`)
  appendQueryParams(url, queryParams)
  return url
}

function customEndpointUrl(auth: DocusignAuth, rawUrl: string, queryParams?: JsonObject): URL {
  const base = restBaseUrl(auth)
  let url: URL
  if (/^https?:\/\//i.test(rawUrl)) {
    url = new URL(rawUrl)
    if (url.origin !== new URL(base).origin) {
      throw new Error('Docusign custom API calls must stay on the selected Docusign environment origin')
    }
  } else {
    const normalizedPath = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`
    url = new URL(`${base}${normalizedPath}`)
  }
  appendQueryParams(url, queryParams)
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
  if (remaining <= 0) throw new Error('Too many Docusign redirects')
  const location = response.headers.get('location')
  if (!location) return response
  const nextUrl = new URL(location, url)
  if (nextUrl.origin !== allowedOrigin) {
    throw new Error('Docusign redirect left the selected environment origin')
  }
  const nextInit = { ...init }
  if (response.status === 303) {
    nextInit.method = 'GET'
    delete nextInit.body
  }
  return fetchWithScopedRedirects(nextUrl, nextInit, allowedOrigin, followRedirects, remaining - 1)
}

async function docusignRequest(
  authInput: unknown,
  path: string,
  options: DocusignRequestOptions = {},
): Promise<Response> {
  const auth = getAuth(authInput)
  const accessToken = await requestAccessToken(auth)
  const url = endpointUrl(auth, path, options.queryParams)
  const headers = new Headers(options.headers)
  if (options.accept) headers.set('Accept', options.accept)
  headers.set('Authorization', `Bearer ${accessToken}`)

  const controller = options.timeoutMs && options.timeoutMs > 0 ? new AbortController() : undefined
  const timeout = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : undefined
  try {
    return await fetchWithScopedRedirects(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      signal: controller?.signal,
    }, new URL(restBaseUrl(auth)).origin, Boolean(options.followRedirects))
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

async function docusignJson(auth: unknown, path: string, options: DocusignRequestOptions = {}): Promise<unknown> {
  const response = await docusignRequest(auth, path, {
    ...options,
    accept: options.accept ?? 'application/json',
  })
  const body = await readBody(response)
  if (!response.ok) {
    throw new DocusignApiError(`Docusign API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`, response.status, body)
  }
  return body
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
  throw new Error('URL is required')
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
  if (normalized.includes('xml')) return 'xml'
  return 'bin'
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function jsonRequestBody(value: unknown): string {
  return JSON.stringify(isJsonObject(value) ? cleanBody(value) : value ?? {})
}

function jsonRequestOptions(method: string, body?: unknown, queryParams?: JsonObject): DocusignRequestOptions {
  return {
    method,
    queryParams,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : jsonRequestBody(body),
  }
}

function accountPath(accountId: string, path: string): string {
  return `/v2.1/accounts/${encodeSegment(accountId)}${path}`
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function headerValuesMatching(headers: Record<string, unknown> | undefined, pattern: RegExp): string[] {
  const values: string[] = []
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (pattern.test(key.toLowerCase()) && hasValue(value)) values.push(String(value))
  }
  return values
}

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function rawWebhookBody(context: any, body: JsonObject): string {
  const raw = context.payload?.rawBody ?? context.payload?.raw
  if (typeof raw === 'string') return raw
  return JSON.stringify(body)
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return bytesToBase64(new Uint8Array(signature))
}

async function verifyConnectSignature(
  primaryKey: string | undefined,
  secondaryKey: string | undefined,
  headers: Record<string, unknown> | undefined,
  rawBody: string,
): Promise<boolean | undefined> {
  const keys = [primaryKey, secondaryKey].filter(hasValue).map(String)
  if (!keys.length) return undefined
  const signatures = headerValuesMatching(headers, /^x-docusign-signature-\d+$/)
  if (!signatures.length) return false
  for (const key of keys) {
    const expected = await hmacSha256Base64(key, rawBody)
    if (signatures.includes(expected)) return true
  }
  return false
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

function firstString(...values: Array<unknown>): string | undefined {
  for (const value of values) {
    if (hasValue(value)) return String(value)
  }
  return undefined
}

function connectData(body: JsonObject): JsonObject {
  return objectValue(body.data) ?? objectValue(body.envelopeSummary) ?? {}
}

function connectEventName(body: JsonObject): string {
  const data = connectData(body)
  return firstString(
    body.event,
    body.eventType,
    body.eventName,
    data.event,
    data.eventType,
    data.eventName,
    data.envelopeEventStatusCode,
    data.recipientEventStatusCode,
    data.status,
    nestedString(data, ['envelopeSummary', 'status']),
    body.status,
  ) ?? 'docusign.connect'
}

function connectEnvelopeId(body: JsonObject): string | undefined {
  const data = connectData(body)
  return firstString(
    body.envelopeId,
    data.envelopeId,
    nestedString(data, ['envelopeSummary', 'envelopeId']),
    nestedString(body, ['envelopeSummary', 'envelopeId']),
  )
}

function connectRecipientId(body: JsonObject): string | undefined {
  const data = connectData(body)
  const recipient = objectValue(data.recipient) ?? objectValue(body.recipient)
  return firstString(
    body.recipientId,
    data.recipientId,
    recipient?.recipientId,
    recipient?.recipientIdGuid,
    recipient?.clientUserId,
    nestedString(data, ['recipientStatus', 'recipientId']),
  )
}

function connectStatus(body: JsonObject): string | undefined {
  const data = connectData(body)
  return firstString(
    body.status,
    data.status,
    data.envelopeStatus,
    data.recipientStatus,
    nestedString(data, ['envelopeSummary', 'status']),
    nestedString(data, ['recipientStatus', 'status']),
  )
}

function connectDedupeKey(body: JsonObject, headers?: Record<string, unknown>): string {
  const data = connectData(body)
  return firstString(
    body.id,
    body.messageId,
    body.notificationId,
    body.deliveryId,
    data.id,
    data.messageId,
    headerValue(headers, 'x-docusign-delivery-id'),
    headerValue(headers, 'x-docusign-trace-token'),
  ) ?? `${connectEventName(body)}:${connectEnvelopeId(body) ?? 'unknown'}:${connectRecipientId(body) ?? ''}:${connectStatus(body) ?? ''}`
}

function matchesFilter(value: string | undefined, filters?: unknown[]): boolean {
  if (!filters?.length) return true
  const normalized = (value ?? '').toLowerCase()
  return filters.map(String).some(filter => {
    const entry = filter.toLowerCase()
    if (entry.endsWith('*')) return normalized.startsWith(entry.slice(0, -1))
    return normalized === entry
  })
}

async function filteredConnectEvents(context: any, defaultEvents?: string[]) {
  const props = context.propsValue as {
    events?: unknown[]
    statuses?: unknown[]
    envelopeId?: string
    recipientId?: string
    primaryHmacKey?: string
    secondaryHmacKey?: string
    requireValidSignature?: boolean
  }
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const rawBody = rawWebhookBody(context, body)
  const signatureVerified = await verifyConnectSignature(props.primaryHmacKey, props.secondaryHmacKey, headers, rawBody)
  if (props.requireValidSignature && signatureVerified !== true) return []

  const event = connectEventName(body)
  const envelopeId = connectEnvelopeId(body)
  const recipientId = connectRecipientId(body)
  const status = connectStatus(body)
  if (!matchesFilter(event, props.events?.length ? props.events : defaultEvents)) return []
  if (!matchesFilter(status, props.statuses)) return []
  if (props.envelopeId && envelopeId !== props.envelopeId) return []
  if (props.recipientId && recipientId !== props.recipientId) return []

  return [{
    ...body,
    _event: event,
    _envelope_id: envelopeId,
    _recipient_id: recipientId,
    _status: status,
    _dedupe_key: connectDedupeKey(body, headers),
    _signature_header_present: headerValuesMatching(headers, /^x-docusign-signature-\d+$/).length > 0,
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

const listEnvelopes = createAction({
  name: 'listEnvelopes',
  displayName: 'List envelopes',
  description: 'List / search envelopes',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    fromDate: Property.DateTime({ displayName: 'From date', required: false }),
    toDate: Property.DateTime({ displayName: 'To date', required: false }),
    searchText: Property.ShortText({ displayName: 'Search text', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    include: Property.Array({ displayName: 'Include (e.g. recipients)', required: false }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as {
      accountId: string
      fromDate?: string
      toDate?: string
      searchText?: string
      status?: string
      include?: unknown[]
    }
    let startPosition = 0
    const envelopes: unknown[] = []
    let done = false
    while (!done) {
      const page = await docusignJson(auth, `/v2.1/accounts/${encodeURIComponent(input.accountId)}/envelopes`, {
        queryParams: {
          count: '100',
          start_position: String(startPosition),
          from_date: input.fromDate,
          to_date: input.toDate,
          search_text: input.searchText,
          status: input.status,
          include: input.include?.map(String).join(','),
        },
      })
      if (isJsonObject(page) && Array.isArray(page.envelopes)) envelopes.push(...page.envelopes)
      const endPosition = isJsonObject(page) && typeof page.endPosition === 'string' ? Number.parseInt(page.endPosition, 10) : NaN
      const totalSetSize = isJsonObject(page) && typeof page.totalSetSize === 'string' ? Number.parseInt(page.totalSetSize, 10) : NaN
      done = !Number.isFinite(endPosition) || !Number.isFinite(totalSetSize) || endPosition + 1 >= totalSetSize
      startPosition = Number.isFinite(endPosition) ? endPosition + 1 : startPosition + 100
    }
    return envelopes
  },
})

const createEnvelope = createAction({
  name: 'createEnvelope',
  displayName: 'Create envelope',
  description: 'Create a Docusign envelope. Include `status: sent` in the body to send immediately.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelope: Property.Json({ displayName: 'Envelope Definition', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelope: unknown }
    return docusignJson(auth, accountPath(input.accountId, '/envelopes'), jsonRequestOptions('POST', input.envelope))
  },
})

const getEnvelope = createAction({
  name: 'getEnvelope',
  displayName: 'Get envelope',
  description: 'Get Docusign envelope',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}`))
  },
})

const updateEnvelope = createAction({
  name: 'updateEnvelope',
  displayName: 'Update envelope',
  description: 'Update an envelope, including status transitions such as sending a draft or voiding an envelope.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    envelopeUpdate: Property.Json({ displayName: 'Envelope Update', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; envelopeUpdate: unknown }
    return docusignJson(
      auth,
      accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}`),
      jsonRequestOptions('PUT', input.envelopeUpdate),
    )
  },
})

const listEnvelopeDocuments = createAction({
  name: 'listEnvelopeDocuments',
  displayName: 'List envelope documents',
  description: 'List document metadata for an envelope',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/documents`))
  },
})

const getDocument = createAction({
  name: 'getDocument',
  displayName: 'Get document',
  description: 'Get document from a specific envelope',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    documentId: Property.ShortText({
      displayName: 'Document ID',
      description: 'The ID of the document to retrieve. Alternatively, you can use one of the following special keywords:\n\ncombined: Retrieves all of the documents as a single PDF file. When the query parameter certificate is true, the certificate of completion is included in the PDF file. When the query parameter certificate is false, the certificate of completion is not included in the PDF file.\narchive: Retrieves a ZIP archive that contains all of the PDF documents and the certificate of completion.\ncertificate: Retrieves only the certificate of completion as a PDF file.\nportfolio: Retrieves the envelope documents as a PDF portfolio.\n',
      required: true,
    }),
  },
  async run({ auth, propsValue, files }) {
    const input = propsValue as { accountId: string; envelopeId: string; documentId: string }
    const response = await docusignRequest(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/documents/${encodeSegment(input.documentId)}`), {
      accept: 'application/pdf,application/zip,application/octet-stream,*/*',
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const message = new TextDecoder().decode(bytes)
      throw new DocusignApiError(`Docusign document request failed (${response.status}): ${message}`, response.status, message)
    }
    const fileName = input.documentId === 'archive' ? 'archive.zip' : 'document.pdf'
    return files.write(fileWriteInput({ files }, fileName, bytes))
  },
})

const listRecipients = createAction({
  name: 'listRecipients',
  displayName: 'List recipients',
  description: 'List envelope recipients and optionally include tab data.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    includeTabs: Property.Checkbox({ displayName: 'Include Tabs', required: false }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; includeTabs?: boolean }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/recipients`), {
      queryParams: input.includeTabs ? { include_tabs: 'true' } : undefined,
    })
  },
})

const updateRecipients = createAction({
  name: 'updateRecipients',
  displayName: 'Update recipients',
  description: 'Update envelope recipients, including corrections to names, emails, routing, and recipient data.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    recipients: Property.Json({ displayName: 'Recipients Update', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; recipients: unknown }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/recipients`), jsonRequestOptions('PUT', input.recipients))
  },
})

const listRecipientTabs = createAction({
  name: 'listRecipientTabs',
  displayName: 'List recipient tabs',
  description: 'List tabs for a recipient in an envelope.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; recipientId: string }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/recipients/${encodeSegment(input.recipientId)}/tabs`))
  },
})

const createRecipientTabs = createAction({
  name: 'createRecipientTabs',
  displayName: 'Create recipient tabs',
  description: 'Add tabs to a recipient in an envelope.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
    tabs: Property.Json({ displayName: 'Tabs', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; recipientId: string; tabs: unknown }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/recipients/${encodeSegment(input.recipientId)}/tabs`), jsonRequestOptions('POST', input.tabs))
  },
})

const updateRecipientTabs = createAction({
  name: 'updateRecipientTabs',
  displayName: 'Update recipient tabs',
  description: 'Update tabs for a recipient in an envelope.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
    tabs: Property.Json({ displayName: 'Tabs Update', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; recipientId: string; tabs: unknown }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/recipients/${encodeSegment(input.recipientId)}/tabs`), jsonRequestOptions('PUT', input.tabs))
  },
})

const listTemplates = createAction({
  name: 'listTemplates',
  displayName: 'List templates',
  description: 'List or search account templates.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    searchText: Property.ShortText({ displayName: 'Search Text', required: false }),
    fromDate: Property.DateTime({ displayName: 'From Date', required: false }),
    toDate: Property.DateTime({ displayName: 'To Date', required: false }),
    include: Property.Array({ displayName: 'Include', required: false }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; searchText?: string; fromDate?: string; toDate?: string; include?: unknown[] }
    let startPosition = 0
    const templates: unknown[] = []
    let done = false
    while (!done) {
      const page = await docusignJson(auth, accountPath(input.accountId, '/templates'), {
        queryParams: {
          count: '100',
          start_position: String(startPosition),
          search_text: input.searchText,
          from_date: input.fromDate,
          to_date: input.toDate,
          include: input.include?.map(String).join(','),
        },
      })
      if (isJsonObject(page) && Array.isArray(page.envelopeTemplates)) templates.push(...page.envelopeTemplates)
      const endPosition = isJsonObject(page) && typeof page.endPosition === 'string' ? Number.parseInt(page.endPosition, 10) : NaN
      const totalSetSize = isJsonObject(page) && typeof page.totalSetSize === 'string' ? Number.parseInt(page.totalSetSize, 10) : NaN
      done = !Number.isFinite(endPosition) || !Number.isFinite(totalSetSize) || endPosition + 1 >= totalSetSize
      startPosition = Number.isFinite(endPosition) ? endPosition + 1 : startPosition + 100
    }
    return templates
  },
})

const getTemplate = createAction({
  name: 'getTemplate',
  displayName: 'Get template',
  description: 'Get a Docusign template by ID.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    include: Property.Array({ displayName: 'Include', required: false }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; templateId: string; include?: unknown[] }
    return docusignJson(auth, accountPath(input.accountId, `/templates/${encodeSegment(input.templateId)}`), {
      queryParams: { include: input.include?.map(String).join(',') },
    })
  },
})

const createRecipientView = createAction({
  name: 'createRecipientView',
  displayName: 'Create recipient view',
  description: 'Create an embedded signing URL for a recipient.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    viewRequest: Property.Json({ displayName: 'Recipient View Request', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; viewRequest: unknown }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/views/recipient`), jsonRequestOptions('POST', input.viewRequest))
  },
})

const createSenderView = createAction({
  name: 'createSenderView',
  displayName: 'Create sender view',
  description: 'Create an embedded sending/correcting URL for an envelope.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: true }),
    viewRequest: Property.Json({ displayName: 'Sender View Request', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; envelopeId: string; viewRequest: unknown }
    return docusignJson(auth, accountPath(input.accountId, `/envelopes/${encodeSegment(input.envelopeId)}/views/sender`), jsonRequestOptions('POST', input.viewRequest))
  },
})

const listConnectConfigurations = createAction({
  name: 'listConnectConfigurations',
  displayName: 'List Connect configurations',
  description: 'List account-level Docusign Connect webhook configurations.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string }
    return docusignJson(auth, accountPath(input.accountId, '/connect'))
  },
})

const getConnectConfiguration = createAction({
  name: 'getConnectConfiguration',
  displayName: 'Get Connect configuration',
  description: 'Get an account-level Docusign Connect configuration.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    connectId: Property.ShortText({ displayName: 'Connect ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; connectId: string }
    return docusignJson(auth, accountPath(input.accountId, `/connect/${encodeSegment(input.connectId)}`))
  },
})

const createConnectConfiguration = createAction({
  name: 'createConnectConfiguration',
  displayName: 'Create Connect configuration',
  description: 'Create an account-level Docusign Connect webhook configuration.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    configuration: Property.Json({ displayName: 'Connect Configuration', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; configuration: unknown }
    return docusignJson(auth, accountPath(input.accountId, '/connect'), jsonRequestOptions('POST', input.configuration))
  },
})

const updateConnectConfiguration = createAction({
  name: 'updateConnectConfiguration',
  displayName: 'Update Connect configuration',
  description: 'Update an account-level Docusign Connect webhook configuration.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    configuration: Property.Json({ displayName: 'Connect Configuration Update', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; configuration: unknown }
    return docusignJson(auth, accountPath(input.accountId, '/connect'), jsonRequestOptions('PUT', input.configuration))
  },
})

const deleteConnectConfiguration = createAction({
  name: 'deleteConnectConfiguration',
  displayName: 'Delete Connect configuration',
  description: 'Delete a Docusign Connect configuration.',
  auth: docusignAuth,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    connectId: Property.ShortText({ displayName: 'Connect ID', required: true }),
  },
  async run({ auth, propsValue }) {
    const input = propsValue as { accountId: string; connectId: string }
    return docusignJson(auth, accountPath(input.accountId, `/connect/${encodeSegment(input.connectId)}`), jsonRequestOptions('DELETE'))
  },
})

const customApiCall = createAction({
  auth: docusignAuth,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Docusign eSignature REST API call.',
  requireAuth: true,
  props: {
    url: Property.DynamicProperties({
      auth: docusignAuth,
      displayName: '',
      required: true,
      refreshers: [],
      props: async ({ auth }) => {
        const baseUrl = auth ? restBaseUrl(getAuth(auth)) : 'https://demo.docusign.net/restapi'
        return {
          url: Property.ShortText({
            displayName: 'URL',
            description: `You can either use the full URL or the relative path to the base URL i.e ${baseUrl}/resource or /resource`,
            required: true,
            defaultValue: auth ? baseUrl : '',
          }),
        }
      },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    headers: Property.Object({
      displayName: 'Headers',
      description: 'Authorization headers are injected automatically from your connection.',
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
      auth: docusignAuth,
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
    const propsValue = context.propsValue as {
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
    }

    const auth = getAuth(context.auth)
    const accessToken = await requestAccessToken(auth)
    const method = String(propsValue.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) {
      throw new Error(`Unsupported Docusign HTTP method: ${method}`)
    }
    const headers = asStringRecord(propsValue.headers)
    const body = await makeBody(String(propsValue.body_type ?? 'none'), propsValue.body, headers)
    const url = customEndpointUrl(auth, unwrapDynamicUrl(propsValue.url), propsValue.queryParams)

    const requestHeaders = new Headers(headers)
    requestHeaders.set('Authorization', `Bearer ${accessToken}`)
    const controller = propsValue.timeout && propsValue.timeout > 0 ? new AbortController() : undefined
    const timeout = controller ? setTimeout(() => controller.abort(), Number(propsValue.timeout) * 1000) : undefined

    try {
      let response: Response
      try {
        response = await fetchWithScopedRedirects(url, {
          method,
          headers: requestHeaders,
          body: ['GET', 'HEAD'].includes(method) ? undefined : body,
          signal: controller?.signal,
        }, new URL(restBaseUrl(auth)).origin, Boolean(propsValue.followRedirects))
      } finally {
        if (timeout) clearTimeout(timeout)
      }

      const responseHeaders = Object.fromEntries(response.headers.entries())
      if (propsValue.response_is_binary) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!response.ok) {
          const message = new TextDecoder().decode(bytes)
          if (propsValue.failsafe) return `Docusign API error (${response.status}): ${message}`
          throw new DocusignApiError(`Docusign API error (${response.status}): ${message}`, response.status, message)
        }
        const extension = contentTypeExtension(response.headers.get('content-type'))
        const file = await context.files.write(fileWriteInput(context, `output.${extension}`, bytes))
        return { status: response.status, headers: responseHeaders, body: file }
      }

      const bodyValue = await readBody(response)
      const result = { status: response.status, headers: responseHeaders, body: bodyValue }
      if (!response.ok) {
        const message = `Docusign API error (${response.status}): ${typeof bodyValue === 'string' ? bodyValue : JSON.stringify(bodyValue)}`
        if (propsValue.failsafe) return message
        throw new DocusignApiError(message, response.status, bodyValue)
      }
      return result
    } catch (error) {
      if (propsValue.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

const connectWebhookInstructions = `## Setup Instructions

Create an account-level Connect configuration or add an envelope-level \`eventNotification\` object in Docusign. Set the listener URL to:

\`{{webhookUrl}}\`

Enable JSON payloads and HMAC security when possible. Docusign signs Connect payloads with \`X-Docusign-Signature-1\`, \`X-Docusign-Signature-2\`, and later numbered headers. Weavz verifies those headers against the exact raw request body when you provide the HMAC key.`

function connectTrigger(name: string, displayName: string, description: string, defaultEvents?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      instructions: Property.MarkDown({ value: connectWebhookInstructions }),
      events: Property.Array({ displayName: 'Events', description: 'Exact event names or prefixes ending in *', required: false, defaultValue: defaultEvents }),
      statuses: Property.Array({ displayName: 'Statuses', required: false }),
      envelopeId: Property.ShortText({ displayName: 'Envelope ID', required: false }),
      recipientId: Property.ShortText({ displayName: 'Recipient ID', required: false }),
      primaryHmacKey: Property.ShortText({ displayName: 'Primary HMAC Key', required: false }),
      secondaryHmacKey: Property.ShortText({ displayName: 'Secondary HMAC Key', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false }),
    },
    sampleData: {
      event: defaultEvents?.[0]?.replace('*', 'sent') ?? 'envelope-sent',
      data: {
        accountId: 'acct-1',
        envelopeId: 'env-1',
        envelopeSummary: { envelopeId: 'env-1', status: 'sent' },
      },
    },
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return filteredConnectEvents(context, defaultEvents)
    },
  })
}

export const docusign = createPiece({
  displayName: 'Docusign',
  auth: docusignAuth,
  minimumSupportedRelease: '0.73.0',
  logoUrl: 'https://weavz.io/integrations/docusign.svg',
  authors: ['AdamSelene'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  actions: [
    listEnvelopes,
    createEnvelope,
    getEnvelope,
    updateEnvelope,
    listEnvelopeDocuments,
    getDocument,
    listRecipients,
    updateRecipients,
    listRecipientTabs,
    createRecipientTabs,
    updateRecipientTabs,
    listTemplates,
    getTemplate,
    createRecipientView,
    createSenderView,
    listConnectConfigurations,
    getConnectConfiguration,
    createConnectConfiguration,
    updateConnectConfiguration,
    deleteConnectConfiguration,
    customApiCall,
  ],
  triggers: [
    connectTrigger('connect_event_received', 'Connect Event Received', 'Receive any Docusign Connect webhook event'),
    connectTrigger('envelope_status_changed', 'Envelope Status Changed', 'Receive Docusign Connect envelope events', ['envelope-*']),
    connectTrigger('recipient_status_changed', 'Recipient Status Changed', 'Receive Docusign Connect recipient events', ['recipient-*']),
  ],
})
