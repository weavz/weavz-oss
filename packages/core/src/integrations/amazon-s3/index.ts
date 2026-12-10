import { Buffer } from 'node:buffer'
import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { MarkdownVariant, PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type AmazonS3Auth = {
  type?: string
  props?: AmazonS3AuthProps
} & Partial<AmazonS3AuthProps>

type AmazonS3AuthProps = {
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  endpoint?: string
  region: string
}

type BodyValue = string | ArrayBuffer | Uint8Array | Buffer
type S3ListedFile = {
  Key: string
  Size: number
  LastModified: string
  ETag: string
  StorageClass?: string
}

const REGION_OPTIONS = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'af-south-1',
  'ap-east-1', 'ap-south-1', 'ap-northeast-3', 'ap-northeast-2',
  'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ca-central-1',
  'eu-central-1', 'eu-west-1', 'eu-west-2', 'eu-south-1', 'eu-west-3',
  'eu-north-1', 'me-south-1', 'sa-east-1', 'eu-south-2', 'ap-south-2',
  'ap-southeast-3', 'ap-southeast-4', 'cn-north-1', 'cn-northwest-1',
  'eu-central-2', 'me-central-1',
]

const CONTENT_TYPES: Record<string, string> = {
  csv: 'text/csv',
  gif: 'image/gif',
  html: 'text/html',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  md: 'text/markdown',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  png: 'image/png',
  txt: 'text/plain',
  webm: 'video/webm',
  webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xml: 'application/xml',
  zip: 'application/zip',
}

function getAuth(auth: AmazonS3Auth): AmazonS3AuthProps {
  return (auth.props ?? auth) as AmazonS3AuthProps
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

function encodePathPart(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

function encodeKey(key: string): string {
  if (!key) return ''
  return key.split('/').map(encodePathPart).join('/')
}

function normalizeEndpoint(endpoint?: string): string | undefined {
  if (!endpoint?.trim()) return undefined
  return endpoint.trim().replace(/\/+$/, '')
}

function awsS3Host(region: string, bucket: string): string {
  const suffix = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com'
  return `${bucket}.s3.${region}.${suffix}`
}

function awsServiceHost(service: string, region: string): string {
  const suffix = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com'
  return `${service}.${region}.${suffix}`
}

function resolveTarget(auth: AmazonS3AuthProps, key = ''): { host: string; url: string; canonicalUri: string } {
  const encodedKey = encodeKey(key)
  const endpoint = normalizeEndpoint(auth.endpoint)
  if (endpoint) {
    const url = new URL(endpoint)
    const basePath = url.pathname.replace(/\/+$/, '')
    const canonicalUri = `${basePath}/${encodePathPart(auth.bucket)}${encodedKey ? `/${encodedKey}` : ''}` || '/'
    return {
      host: url.host,
      url: `${url.origin}${canonicalUri}`,
      canonicalUri,
    }
  }

  const host = awsS3Host(auth.region, auth.bucket)
  const canonicalUri = `/${encodedKey}`
  return { host, url: `https://${host}${canonicalUri}`, canonicalUri }
}

function canonicalQuery(entries: Array<[string, string]>): string {
  return entries
    .map(([key, value]) => [encodePathPart(key), encodePathPart(value)] as [string, string])
    .sort(([aKey, aVal], [bKey, bVal]) => {
      if (aKey !== bKey) return aKey < bKey ? -1 : 1
      if (aVal === bVal) return 0
      return aVal < bVal ? -1 : 1
    })
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
}

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    normalized[key.toLowerCase()] = value.trim().replace(/\s+/g, ' ')
  }
  return normalized
}

async function signHeaders(params: {
  auth: AmazonS3AuthProps
  method: string
  canonicalUri: string
  queryString: string
  headers: Record<string, string>
  body?: BodyValue
  payloadHash?: string
  service?: string
}): Promise<Record<string, string>> {
  const { amzDate, dateStamp } = awsDate()
  const service = params.service ?? 's3'
  const credentialScope = `${dateStamp}/${params.auth.region}/${service}/aws4_request`
  const payloadHash = params.payloadHash ?? await sha256Hex(params.body ?? '')
  const headers = normalizeHeaders({
    ...params.headers,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
  })
  const signedHeaders = Object.keys(headers).sort().join(';')
  const canonicalHeaders = Object.keys(headers).sort().map(key => `${key}:${headers[key]}\n`).join('')
  const canonicalRequest = [
    params.method,
    params.canonicalUri || '/',
    params.queryString,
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
  const signature = bytesToHex(await hmac(await signingKey(params.auth.secretAccessKey, dateStamp, params.auth.region, service), stringToSign))
  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.auth.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}

async function presignedUrl(auth: AmazonS3AuthProps, method: 'GET' | 'PUT', key: string, expiresInMinutes: number): Promise<string> {
  const { amzDate, dateStamp } = awsDate()
  const service = 's3'
  const target = resolveTarget(auth, key)
  const credentialScope = `${dateStamp}/${auth.region}/${service}/aws4_request`
  const expiresSeconds = Math.max(1, Math.floor((expiresInMinutes || 10) * 60))
  const queryEntries: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${auth.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ]
  const queryString = canonicalQuery(queryEntries)
  const canonicalRequest = [
    method,
    target.canonicalUri || '/',
    queryString,
    `host:${target.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n')
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n')
  const signature = bytesToHex(await hmac(await signingKey(auth.secretAccessKey, dateStamp, auth.region, service), stringToSign))
  return `${target.url}?${queryString}&X-Amz-Signature=${signature}`
}

async function s3Request(auth: AmazonS3AuthProps, method: string, key = '', query: Array<[string, string]> = [], body?: BodyValue, extraHeaders: Record<string, string> = {}): Promise<Response> {
  const target = resolveTarget(auth, key)
  const queryString = canonicalQuery(query)
  const signedHeaders = await signHeaders({
    auth,
    method,
    canonicalUri: target.canonicalUri,
    queryString,
    headers: { host: target.host, ...extraHeaders },
    body,
  })
  const response = await fetch(`${target.url}${queryString ? `?${queryString}` : ''}`, {
    method,
    headers: signedHeaders,
    body: method === 'GET' || method === 'HEAD' ? undefined : bodyToBytes(body ?? ''),
  })
  if (!response.ok) {
    throw new Error(`AWS S3 error (${response.status}): ${await response.text()}`)
  }
  return response
}

async function awsJsonRequest<T>(auth: AmazonS3AuthProps, service: string, target: string, body: Record<string, unknown>): Promise<T> {
  const requestBody = JSON.stringify(body)
  const host = awsServiceHost(service, auth.region)
  const signedHeaders = await signHeaders({
    auth,
    service,
    method: 'POST',
    canonicalUri: '/',
    queryString: '',
    headers: {
      host,
      'content-type': 'application/x-amz-json-1.1',
      'x-amz-target': target,
    },
    body: requestBody,
  })
  const response = await fetch(`https://${host}/`, {
    method: 'POST',
    headers: signedHeaders,
    body: requestBody,
  })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) as Record<string, unknown> : {}
  if (!response.ok) {
    const type = String(parsed.__type || parsed.code || '')
    const name = type.split('#').pop() || type.split('.').pop() || `HTTP ${response.status}`
    const message = String(parsed.message || parsed.Message || response.statusText)
    const error = new Error(message)
    error.name = name
    throw error
  }
  return parsed as T
}

async function getSecretString(auth: AmazonS3AuthProps, secretId: string): Promise<string> {
  const response = await awsJsonRequest<{ SecretString?: string }>(auth, 'secretsmanager', 'secretsmanager.GetSecretValue', { SecretId: secretId })
  if (!response.SecretString) {
    throw new Error(`Secret ${secretId} does not contain a string value`)
  }
  return response.SecretString.trim()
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

function xmlValue(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`).exec(xml)
  return match?.[1] ? decodeXmlEntities(match[1]) : undefined
}

function parseListObjects(xml: string): {
  files: S3ListedFile[]
  isTruncated: boolean
  nextContinuationToken?: string
} {
  const files: S3ListedFile[] = []
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g
  let match: RegExpExecArray | null
  while ((match = contentsRegex.exec(xml)) !== null) {
    const block = match[1]
    const key = xmlValue(block, 'Key')
    const size = Number(xmlValue(block, 'Size'))
    const lastModified = xmlValue(block, 'LastModified')
    const etag = xmlValue(block, 'ETag')
    if (!key || !Number.isFinite(size) || !lastModified || !etag) continue
    files.push({
      Key: key,
      Size: size,
      LastModified: lastModified,
      ETag: etag,
      StorageClass: xmlValue(block, 'StorageClass'),
    })
  }
  files.sort((a, b) => new Date(b.LastModified).getTime() - new Date(a.LastModified).getTime())
  return {
    files,
    isTruncated: xmlValue(xml, 'IsTruncated') === 'true',
    nextContinuationToken: xmlValue(xml, 'NextContinuationToken'),
  }
}

function contentTypeFromExtension(extension?: string): string | undefined {
  if (!extension) return undefined
  return CONTENT_TYPES[extension.replace(/^\./, '').toLowerCase()]
}

function extensionFromContentType(contentType: string): string | undefined {
  const normalized = contentType.split(';', 1)[0].trim().toLowerCase()
  return Object.entries(CONTENT_TYPES).find(([, type]) => type === normalized)?.[0]
}

function basename(path: string): string {
  return path.split('/').filter(Boolean).pop() || path
}

function isValidContentType(contentType: string): boolean {
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+\/[!#$%&'*+\-.^_`|~0-9A-Za-z]+(?:\s*;\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=("[^"]*"|[!#$%&'*+\-.^_`|~0-9A-Za-z]+))*$/.test(contentType.trim())
}

async function listFiles(auth: AmazonS3AuthProps, prefix?: string, maxKeys = 1000, continuationToken?: string) {
  const query: Array<[string, string]> = [
    ['list-type', '2'],
    ['max-keys', String(Math.min(Math.max(maxKeys || 1000, 1), 1000))],
  ]
  if (prefix) query.push(['prefix', prefix])
  if (continuationToken) query.push(['continuation-token', continuationToken])
  const response = await s3Request(auth, 'GET', '', query)
  return parseListObjects(await response.text())
}

const amazonS3Auth = PieceAuth.CustomAuth({
  description: `Connect your Amazon S3 account to read, write, and manage files in your buckets.`,
  props: {
    accessKeyId: Property.ShortText({ displayName: 'Access Key ID', required: true }),
    secretAccessKey: PieceAuth.SecretText({ displayName: 'Secret Access Key', required: true }),
    bucket: Property.ShortText({ displayName: 'Bucket Name', required: true }),
    endpoint: Property.ShortText({
      displayName: 'Endpoint (Optional)',
      description: 'Leave blank for Amazon S3. Set for S3-compatible services such as MinIO, DigitalOcean Spaces, or Backblaze B2.',
      required: false,
    }),
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: true,
      options: {
        options: REGION_OPTIONS.map(region => ({ label: region === 'us-east-1' ? 'Default' : region, value: region })),
      },
      defaultValue: 'us-east-1',
    }),
  },
  async validate({ auth }) {
    try {
      await listFiles(getAuth(auth as AmazonS3Auth), undefined, 1)
      return { valid: true }
    } catch (err) {
      return { valid: false, error: err instanceof Error ? err.message : String(err) }
    }
  },
  required: true,
})

const uploadFileAction = createAction({
  auth: amazonS3Auth,
  name: 'upload-file',
  displayName: 'Upload File',
  description: 'Upload a file to S3',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'The file to upload to S3.', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name (Optional)', required: false }),
    acl: Property.StaticDropdown({
      displayName: 'Access Control (ACL)',
      required: false,
      options: {
        options: [
          { label: 'Private (only your account)', value: 'private' },
          { label: 'Public Read (anyone can view)', value: 'public-read' },
          { label: 'Public Read/Write (anyone can view and upload)', value: 'public-read-write' },
          { label: 'Authenticated AWS Users Read', value: 'authenticated-read' },
          { label: 'AWS EC2 Read (aws-exec-read)', value: 'aws-exec-read' },
          { label: 'Bucket Owner Read', value: 'bucket-owner-read' },
          { label: 'Bucket Owner Full Control', value: 'bucket-owner-full-control' },
        ],
      },
    }),
    type: Property.ShortText({ displayName: 'Content Type', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { file, fileName, acl, type } = context.propsValue as {
      file: unknown
      fileName?: string
      acl?: string
      type?: string
    }

    if (type && !isValidContentType(type)) {
      throw new Error('The content type entered does not exist or is misspelled, please check your input.')
    }
    const resolved = await resolveFileInput(file, { defaultFilename: fileName || 'upload', defaultMimeType: type || 'application/octet-stream' })
    let contentType = type || resolved.mimeType || contentTypeFromExtension(resolved.extension)
    if (!contentType) throw new Error('Content type could not be interpreted, please check the input file.')
    const extension = extensionFromContentType(contentType) || resolved.extension?.replace(/^\./, '') || ''
    const suffix = extension ? `.${extension}` : ''
    const generatedName = `${new Date().toISOString()}${Date.now()}${suffix}`
    const inferredName = resolved.filename && !['file', 'upload'].includes(resolved.filename) ? resolved.filename : generatedName
    const finalFileName = fileName
      ? (suffix && !fileName.endsWith(suffix) ? `${fileName}${suffix}` : fileName)
      : (suffix && !inferredName.endsWith(suffix) ? `${inferredName}${suffix}` : inferredName)
    const headers: Record<string, string> = { 'content-type': contentType }
    if (acl) headers['x-amz-acl'] = acl
    const response = await s3Request(auth, 'PUT', finalFileName, [], resolved.bytes, headers)
    return { fileName: finalFileName, etag: response.headers.get('etag') }
  },
})

const readFileAction = createAction({
  auth: amazonS3Auth,
  name: 'read-file',
  displayName: 'Read File',
  description: 'Read a file from S3 to use it in other steps',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'File Path', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { key } = context.propsValue as { key: string }
    const response = await s3Request(auth, 'GET', key)
    return context.files.write({ fileName: key, data: Buffer.from(await response.arrayBuffer()) })
  },
})

const generateSignedUrlAction = createAction({
  auth: amazonS3Auth,
  name: 'generate-signed-url',
  displayName: 'Generate signed URL',
  description: 'Generate a signed URL for a file in an S3 bucket',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'File Path', required: true }),
    expiresIn: Property.Number({ displayName: 'Expires In (minutes)', required: true, defaultValue: 10 }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { key, expiresIn } = context.propsValue as { key: string; expiresIn: number }
    return presignedUrl(auth, 'GET', key, expiresIn ?? 10)
  },
})

const generateSignedUploadUrlAction = createAction({
  auth: amazonS3Auth,
  name: 'generate-signed-upload-url',
  displayName: 'Generate Signed Upload URL',
  description: 'Generate a pre-signed URL that allows direct upload to S3.',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'File Key', required: true }),
    expiresIn: Property.Number({ displayName: 'Expires In (minutes)', required: true, defaultValue: 10 }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { key, expiresIn } = context.propsValue as { key: string; expiresIn: number }
    return { url: await presignedUrl(auth, 'PUT', key, expiresIn ?? 10) }
  },
})

const moveFileAction = createAction({
  auth: amazonS3Auth,
  name: 'moveFile',
  displayName: 'Move File',
  description: 'Move a file to another folder',
  requireAuth: true,
  props: {
    fileKey: Property.ShortText({ displayName: 'File Path', required: true }),
    folderKey: Property.ShortText({ displayName: 'Destination Folder', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { fileKey, folderKey } = context.propsValue as { fileKey: string; folderKey: string }
    const folder = folderKey.endsWith('/') ? folderKey.slice(0, -1) : folderKey
    const newKey = `${folder}/${basename(fileKey)}`
    await s3Request(auth, 'PUT', newKey, [], '', { 'x-amz-copy-source': encodePathPart(`${auth.bucket}/${fileKey}`) })
    await s3Request(auth, 'DELETE', fileKey)
    return { key: newKey }
  },
})

const deleteFileAction = createAction({
  auth: amazonS3Auth,
  name: 'deleteFile',
  displayName: 'Delete File',
  description: 'Deletes an existing file.',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'File Path', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { key } = context.propsValue as { key: string }
    await s3Request(auth, 'DELETE', key)
    return { key, deleted: true }
  },
})

const listFilesAction = createAction({
  auth: amazonS3Auth,
  name: 'list-files',
  displayName: 'List Files',
  description: 'List all files from an S3 bucket folder/prefix.',
  requireAuth: true,
  props: {
    prefix: Property.ShortText({ displayName: 'Folder Path (Optional)', required: false }),
    maxKeys: Property.Number({ displayName: 'Maximum Files', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const { prefix, maxKeys } = context.propsValue as { prefix?: string; maxKeys?: number }
    const result = await listFiles(auth, prefix, maxKeys ?? 1000)
    return {
      files: result.files.map(file => ({
        key: file.Key,
        size: file.Size,
        lastModified: file.LastModified,
        etag: file.ETag,
        storageClass: file.StorageClass,
      })),
      isTruncated: result.isTruncated,
    }
  },
})

const decryptPgpFileAction = createAction({
  auth: amazonS3Auth,
  name: 'decrypt-pgp-file',
  displayName: 'Decrypt PGP File',
  description: 'Decrypt a PGP encrypted file from S3 using a private key stored in AWS Secrets Manager',
  requireAuth: true,
  props: {
    key: Property.ShortText({
      displayName: 'S3 File Key',
      description: 'The key (path) of the encrypted file in S3',
      required: true,
    }),
    secretArn: Property.ShortText({
      displayName: 'Secret ARN',
      description: 'The ARN of the secret in AWS Secrets Manager containing the PGP private key',
      required: true,
    }),
    passphraseArn: Property.ShortText({
      displayName: 'Passphrase ARN',
      description: 'Optional ARN of the secret in AWS Secrets Manager containing the passphrase for the private key (if the key is encrypted)',
      required: false,
    }),
    secretsManagerRegion: Property.ShortText({
      displayName: 'Secrets Manager Region',
      description: 'The AWS region where the Secrets Manager secret is stored (defaults to S3 region if not provided)',
      required: false,
    }),
    allowUnauthenticatedMessages: Property.Checkbox({
      displayName: 'Allow Unauthenticated Messages',
      description: 'Allow decryption of messages without integrity protection (no MDC). Only enable this for legacy files where integrity protection was never used.',
      required: false,
      defaultValue: false,
    }),
    allowInsecureDecryptionWithSigningKeys: Property.Checkbox({
      displayName: 'Allow Decryption With Signing Keys',
      description: 'Allow decryption using a key not marked for encryption use.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const {
      key,
      secretArn,
      passphraseArn,
      secretsManagerRegion,
      allowUnauthenticatedMessages,
      allowInsecureDecryptionWithSigningKeys,
    } = context.propsValue as {
      key: string
      secretArn: string
      passphraseArn?: string
      secretsManagerRegion?: string
      allowUnauthenticatedMessages?: boolean
      allowInsecureDecryptionWithSigningKeys?: boolean
    }

    let encryptedData: Uint8Array
    try {
      encryptedData = new Uint8Array(await (await s3Request(auth, 'GET', key)).arrayBuffer())
    } catch (error) {
      throw new Error(`Failed to download file from S3: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }

    const secretsAuth = { ...auth, region: secretsManagerRegion || auth.region }
    let privateKeyArmored: string
    try {
      privateKeyArmored = await getSecretString(secretsAuth, secretArn)
    } catch (error) {
      if (error instanceof Error && error.name === 'AccessDeniedException') {
        throw new Error(`Access denied when retrieving secret ${secretArn}. Please ensure your AWS credentials have the secretsmanager:GetSecretValue permission for this secret.`)
      }
      if (error instanceof Error && error.name === 'ResourceNotFoundException') {
        throw new Error(`Secret ${secretArn} not found. Please verify the secret ARN is correct and exists in region ${secretsManagerRegion || auth.region}.`)
      }
      if (error instanceof Error && error.name === 'InvalidParameterException') {
        throw new Error(`Invalid secret ARN: ${secretArn}. Please verify the ARN format is correct.`)
      }
      throw new Error(`Failed to retrieve secret from AWS Secrets Manager: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }

    let passphrase: string | undefined
    if (passphraseArn) {
      try {
        passphrase = await getSecretString(secretsAuth, passphraseArn)
      } catch (error) {
        if (error instanceof Error && error.name === 'AccessDeniedException') {
          throw new Error(`Access denied when retrieving passphrase secret ${passphraseArn}. Please ensure your AWS credentials have the secretsmanager:GetSecretValue permission for this secret.`)
        }
        if (error instanceof Error && error.name === 'ResourceNotFoundException') {
          throw new Error(`Passphrase secret ${passphraseArn} not found. Please verify the secret ARN is correct and exists in region ${secretsManagerRegion || auth.region}.`)
        }
        if (error instanceof Error && error.name === 'InvalidParameterException') {
          throw new Error(`Invalid passphrase secret ARN: ${passphraseArn}. Please verify the ARN format is correct.`)
        }
        throw new Error(`Failed to retrieve passphrase from AWS Secrets Manager: ${error instanceof Error ? error.message : 'Unknown error'}`)
      }
    }

    try {
      const openpgp = await import('openpgp')
      let message
      try {
        message = await openpgp.readMessage({ armoredMessage: new TextDecoder().decode(encryptedData) })
      } catch {
        message = await openpgp.readMessage({ binaryMessage: encryptedData })
      }

      let privateKey = await openpgp.readPrivateKey({ armoredKey: privateKeyArmored })
      if (!privateKey.isPrivate()) {
        throw new Error('The provided key is not a private key. Please ensure you are using a private key, not a public key.')
      }
      if (!privateKey.isDecrypted()) {
        if (!passphrase) {
          throw new Error('Private key is encrypted but no passphrase was provided. Please provide a Passphrase ARN.')
        }
        privateKey = await openpgp.decryptKey({ privateKey, passphrase })
      }

      const decrypted = await openpgp.decrypt({
        message,
        decryptionKeys: privateKey,
        format: 'binary',
        config: {
          allowInsecureDecryptionWithSigningKeys: allowInsecureDecryptionWithSigningKeys ?? false,
          allowUnauthenticatedMessages: allowUnauthenticatedMessages ?? false,
        },
      })
      const fileName = basename(key).toLowerCase().replace(/\.(pgp|gpg)$/i, '') || 'decrypted_file'
      return context.files.write({ fileName, data: Buffer.from(decrypted.data) })
    } catch (error) {
      throw new Error(`Failed to decrypt file: ${error instanceof Error ? error.message : 'Unknown error'}`)
    }
  },
})

const newFileTrigger = createTrigger({
  auth: amazonS3Auth,
  name: 'new_file',
  displayName: 'New or Updated File',
  description: 'Triggers when you add or update a file in your bucket. The bucket/folder you choose must not contain more than 10,000 files.',
  props: {
    markdown: Property.MarkDown({
      variant: MarkdownVariant.INFO,
      value: 'Triggers when you add or update a file in your bucket. The bucket/folder you choose must not contain more than 10,000 files.',
    }),
    folderPath: Property.ShortText({ displayName: 'Folder Path', required: false }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: {
    Key: 'myfolder/100-3.png',
    LastModified: '2023-08-04T13:51:26.000Z',
    ETag: '"e9f16cce12352322272525f5af65a2e"',
    Size: 40239,
    StorageClass: 'STANDARD',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const now = new Date().toISOString()
    const folderPath = (context.propsValue as { folderPath?: string }).folderPath
    const items: S3ListedFile[] = []
    let continuationToken: string | undefined
    do {
      const page = await listFiles(auth, folderPath, 1000, continuationToken)
      items.push(...page.files)
      continuationToken = page.nextContinuationToken
      if (items.length >= 10000) break
    } while (continuationToken)
    await context.store.put('lastPoll', now)
    const since = lastPoll ? new Date(lastPoll).getTime() : 0
    return items.filter(file => new Date(file.LastModified).getTime() > since)
  },
  async test(context) {
    const auth = getAuth(context.auth as AmazonS3Auth)
    const folderPath = (context.propsValue as { folderPath?: string }).folderPath
    return (await listFiles(auth, folderPath, 10)).files
  },
})

export const amazonS3 = createPiece({
  displayName: 'Amazon S3',
  description: 'Scalable storage in the cloud',
  logoUrl: 'https://cdn.activepieces.com/pieces/amazon-s3.png',
  minimumSupportedRelease: '0.30.0',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.CONTENT_AND_FILES],
  auth: amazonS3Auth,
  actions: [
    uploadFileAction,
    readFileAction,
    generateSignedUrlAction,
    generateSignedUploadUrlAction,
    moveFileAction,
    deleteFileAction,
    listFilesAction,
    decryptPgpFileAction,
  ],
  triggers: [newFileTrigger],
})
