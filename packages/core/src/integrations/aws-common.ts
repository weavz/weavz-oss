import { PieceAuth, Property } from '@activepieces/pieces-framework'

export type JsonObject = Record<string, unknown>

export type AwsAuth = {
  type?: string
  props?: AwsAuthProps
} & Partial<AwsAuthProps>

export type AwsAuthProps = {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  region: string
}

type BodyValue = string | Uint8Array | ArrayBuffer

export const AWS_REGION_OPTIONS = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2',
  'us-gov-east-1', 'us-gov-west-1',
  'af-south-1', 'ap-east-1', 'ap-east-2', 'ap-south-1', 'ap-northeast-3',
  'ap-northeast-2', 'ap-southeast-1', 'ap-southeast-2', 'ap-southeast-5',
  'ap-southeast-6', 'ap-southeast-7', 'ap-northeast-1', 'ca-central-1',
  'ca-west-1', 'eu-central-1', 'eu-west-1',
  'eu-west-2', 'eu-south-1', 'eu-west-3', 'eu-north-1',
  'me-south-1', 'sa-east-1', 'eu-south-2', 'ap-south-2',
  'ap-southeast-3', 'ap-southeast-4', 'cn-north-1',
  'cn-northwest-1', 'eu-central-2', 'me-central-1', 'il-central-1',
  'mx-central-1',
]

export function awsCredentialsAuth(description: string) {
  return PieceAuth.CustomAuth({
    displayName: 'AWS Credentials',
    description,
    required: true,
    props: {
      accessKeyId: Property.ShortText({ displayName: 'Access Key ID', required: true }),
      secretAccessKey: PieceAuth.SecretText({ displayName: 'Secret Access Key', required: true }),
      sessionToken: PieceAuth.SecretText({ displayName: 'Session Token', description: 'Optional session token for temporary AWS credentials.', required: false }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: true,
        defaultValue: 'us-east-1',
        options: {
          disabled: false,
          options: AWS_REGION_OPTIONS.map(region => ({ label: region, value: region })),
        },
      }),
    },
  })
}

export function getAwsAuth(auth: AwsAuth): AwsAuthProps {
  const value = (auth.props ?? auth) as AwsAuthProps
  if (!value.accessKeyId || !value.secretAccessKey || !value.region) {
    throw new Error('AWS access key ID, secret access key, and region are required.')
  }
  return value
}

export function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(Math.trunc(number), min), max)
}

export function parseJson(value: string, fieldName: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${fieldName} must be valid JSON.`)
  }
}

export function optionalJsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  const parsed = typeof value === 'string' ? parseJson(value, fieldName) : value
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

export function optionalJsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  const parsed = typeof value === 'string' ? parseJson(value, fieldName) : value
  if (!Array.isArray(parsed)) throw new Error(`${fieldName} must be a JSON array.`)
  return parsed
}

export function requiredJsonObject(value: unknown, fieldName: string): JsonObject {
  const parsed = optionalJsonObject(value, fieldName)
  if (!parsed) throw new Error(`${fieldName} is required.`)
  return parsed
}

export function requiredJsonArray(value: unknown, fieldName: string): unknown[] {
  const parsed = optionalJsonArray(value, fieldName)
  if (!parsed) throw new Error(`${fieldName} is required.`)
  return parsed
}

export function compact<T extends JsonObject>(body: T): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

export function csvList(value: unknown): string[] | undefined {
  if (!hasValue(value)) return undefined
  const values = String(value)
    .split(/[\n,]/)
    .map(item => item.trim())
    .filter(Boolean)
  return values.length > 0 ? values : undefined
}

export function awsHost(service: string, region: string): string {
  const suffix = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com'
  return `${service}.${region}.${suffix}`
}

function bodyToBytes(body: BodyValue = ''): Uint8Array {
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof Uint8Array) return body
  return new Uint8Array(body)
}

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(data: BodyValue): Promise<string> {
  return bytesToHex(await crypto.subtle.digest('SHA-256', bodyToBytes(data)))
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const keyBytes = key instanceof Uint8Array ? key : new Uint8Array(key)
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data))
}

async function signingKey(secretAccessKey: string, dateStamp: string, region: string, service: string): Promise<ArrayBuffer> {
  const kDate = await hmac(new TextEncoder().encode(`AWS4${secretAccessKey}`), dateStamp)
  const kRegion = await hmac(kDate, region)
  const kService = await hmac(kRegion, service)
  return hmac(kService, 'aws4_request')
}

function awsDate(now = new Date()): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { amzDate, dateStamp: amzDate.slice(0, 8) }
}

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    normalized[key.toLowerCase()] = String(value).trim().replace(/\s+/g, ' ')
  }
  return normalized
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

function canonicalQuery(url: URL): string {
  const pairs: Array<[string, string]> = []
  url.searchParams.forEach((value, key) => pairs.push([awsEncode(key), awsEncode(value)]))
  pairs.sort(([ak, av], [bk, bv]) => ak === bk ? av.localeCompare(bv) : ak.localeCompare(bk))
  return pairs.map(([key, value]) => `${key}=${value}`).join('&')
}

export async function signAwsRequest(params: {
  auth: AwsAuthProps
  service: string
  method: string
  url: string
  headers?: Record<string, string>
  body?: BodyValue
}): Promise<Record<string, string>> {
  const url = new URL(params.url)
  const body = params.body ?? ''
  const { amzDate, dateStamp } = awsDate()
  const credentialScope = `${dateStamp}/${params.auth.region}/${params.service}/aws4_request`
  const payloadHash = await sha256Hex(body)
  const headers = normalizeHeaders({
    ...(params.headers ?? {}),
    host: url.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    ...(params.auth.sessionToken ? { 'x-amz-security-token': params.auth.sessionToken } : {}),
  })
  const signedHeaders = Object.keys(headers).sort().join(';')
  const canonicalHeaders = Object.keys(headers).sort().map(key => `${key}:${headers[key]}\n`).join('')
  const canonicalRequest = [
    params.method.toUpperCase(),
    url.pathname || '/',
    canonicalQuery(url),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n')
  const signature = bytesToHex(await hmac(await signingKey(params.auth.secretAccessKey, dateStamp, params.auth.region, params.service), stringToSign))
  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.auth.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, body: string) => {
    const lower = body.toLowerCase()
    if (lower === 'amp') return '&'
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower.startsWith('#x')) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16))
    if (lower.startsWith('#')) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10))
    return entity
  })
}

export function xmlValue(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`).exec(xml)
  return match?.[1] !== undefined ? decodeXmlEntities(match[1]) : undefined
}

export function xmlValues(xml: string, tag: string): string[] {
  return Array.from(xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'g')))
    .map(match => decodeXmlEntities(match[1]))
}

export function xmlBlocks(xml: string, tag: string): string[] {
  return Array.from(xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'g')))
    .map(match => match[1])
}

export function xmlError(xml: string): string {
  return xmlValue(xml, 'Message') ?? xmlValue(xml, 'Code') ?? xml.trim()
}

type XmlNode = {
  name: string
  text: string
  children: XmlNode[]
}

function xmlNodeToValue(node: XmlNode): unknown {
  if (node.children.length === 0) return decodeXmlEntities(node.text.trim())
  const grouped: Record<string, unknown[]> = {}
  for (const child of node.children) {
    grouped[child.name] ??= []
    grouped[child.name].push(xmlNodeToValue(child))
  }
  const result: JsonObject = {}
  for (const [key, values] of Object.entries(grouped)) {
    result[key] = values.length === 1 ? values[0] : values
  }
  return result
}

export function parseAwsXml(xml: string): JsonObject {
  const root: XmlNode = { name: 'root', text: '', children: [] }
  const stack: XmlNode[] = [root]
  const tokenPattern = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<([^!?/\s>]+)(?:\s[^>]*)?\/>|<([^!?/\s>]+)(?:\s[^>]*)?>|<\/([^>\s]+)\s*>|([^<]+)/g
  let match: RegExpExecArray | null
  while ((match = tokenPattern.exec(xml)) !== null) {
    const selfClosingName = match[1]
    const openName = match[2]
    const closeName = match[3]
    const text = match[4]
    const current = stack[stack.length - 1]
    if (selfClosingName) {
      current.children.push({ name: selfClosingName, text: '', children: [] })
    } else if (openName) {
      const node = { name: openName, text: '', children: [] }
      current.children.push(node)
      stack.push(node)
    } else if (closeName) {
      if (stack.length > 1) stack.pop()
    } else if (text) {
      current.text += text
    }
  }
  const value = xmlNodeToValue(root)
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

export function asArray<T = unknown>(value: unknown): T[] {
  if (value === undefined || value === null || value === '') return []
  return Array.isArray(value) ? value as T[] : [value as T]
}

export function formBody(params: Record<string, string | number | boolean | undefined>): string {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) body.set(key, String(value))
  }
  return body.toString()
}

export async function awsQueryRequest(auth: AwsAuthProps, service: string, version: string, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  const body = formBody({ Version: version, ...params })
  const host = awsHost(service, auth.region)
  const url = `https://${host}/`
  const headers = await signAwsRequest({
    auth,
    service,
    method: 'POST',
    url,
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body,
  })
  const response = await fetch(url, { method: 'POST', headers, body })
  const text = await response.text()
  if (!response.ok) throw new Error(`AWS ${service} error (${response.status}): ${xmlError(text)}`)
  return text
}

export async function awsJsonRequest<T>(auth: AwsAuthProps, params: {
  service: string
  target: string
  body: JsonObject
  contentType?: 'application/x-amz-json-1.0' | 'application/x-amz-json-1.1'
}): Promise<T> {
  const requestBody = JSON.stringify(params.body)
  const host = awsHost(params.service, auth.region)
  const url = `https://${host}/`
  const headers = await signAwsRequest({
    auth,
    service: params.service,
    method: 'POST',
    url,
    headers: {
      'content-type': params.contentType ?? 'application/x-amz-json-1.1',
      'x-amz-target': params.target,
    },
    body: requestBody,
  })
  const response = await fetch(url, { method: 'POST', headers, body: requestBody })
  const text = await response.text()
  const parsed = text ? parseJson(text, `AWS ${params.service} response`) : {}
  if (!response.ok) {
    const error = parsed && typeof parsed === 'object' ? parsed as JsonObject : {}
    const type = String(error.__type ?? error.code ?? '')
    const name = type.split('#').pop() || type.split('.').pop() || `HTTP ${response.status}`
    const message = String(error.message ?? error.Message ?? response.statusText)
    const thrown = new Error(message)
    thrown.name = name
    throw thrown
  }
  return parsed as T
}

export async function awsRestRequest(auth: AwsAuthProps, params: {
  service: string
  method: string
  path: string
  query?: URLSearchParams
  body?: string
  headers?: Record<string, string>
}): Promise<{ status: number; headers: Headers; text: string; json?: unknown }> {
  const host = awsHost(params.service, auth.region)
  const query = params.query?.toString()
  const url = `https://${host}${params.path}${query ? `?${query}` : ''}`
  const body = params.body ?? ''
  const headers = await signAwsRequest({
    auth,
    service: params.service,
    method: params.method,
    url,
    headers: params.headers,
    body,
  })
  const response = await fetch(url, {
    method: params.method,
    headers,
    ...(hasValue(body) ? { body } : {}),
  })
  const text = await response.text()
  let json: unknown
  if (text && (response.headers.get('content-type') ?? '').includes('json')) {
    json = parseJson(text, `AWS ${params.service} response`)
  }
  if (!response.ok) {
    const message = json && typeof json === 'object'
      ? String((json as JsonObject).message ?? (json as JsonObject).Message ?? text)
      : text
    throw new Error(`AWS ${params.service} error (${response.status}): ${message}`)
  }
  return { status: response.status, headers: response.headers, text, json }
}
