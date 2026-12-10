import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AWSS3Auth = {
  accessKeyId: string
  secretAccessKey: string
  region: string
  bucket: string
}

/**
 * AWS Signature V4 signing implementation using crypto.subtle (Web Crypto API).
 * Compatible with both Node.js and Cloudflare Workers runtimes.
 */

async function hmacSHA256(key: ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data))
}

async function sha256(data: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  return arrayBufferToHex(hash)
}

function arrayBufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function getSignatureKey(secretKey: string, dateStamp: string, region: string, service: string): Promise<ArrayBuffer> {
  const kDate = await hmacSHA256(new TextEncoder().encode(`AWS4${secretKey}`).buffer as ArrayBuffer, dateStamp)
  const kRegion = await hmacSHA256(kDate, region)
  const kService = await hmacSHA256(kRegion, service)
  return hmacSHA256(kService, 'aws4_request')
}

async function signRequest(
  auth: AWSS3Auth,
  method: string,
  path: string,
  queryParams: string,
  headers: Record<string, string>,
  payload: string,
): Promise<Record<string, string>> {
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const service = 's3'
  const credentialScope = `${dateStamp}/${auth.region}/${service}/aws4_request`

  headers['x-amz-date'] = amzDate
  headers['x-amz-content-sha256'] = await sha256(payload)

  const signedHeaderKeys = Object.keys(headers).sort().map(k => k.toLowerCase())
  const signedHeaders = signedHeaderKeys.join(';')

  const canonicalHeaders = signedHeaderKeys
    .map(key => `${key}:${headers[key]}\n`)
    .join('')

  const canonicalRequest = [
    method,
    path || '/',
    queryParams,
    canonicalHeaders,
    signedHeaders,
    headers['x-amz-content-sha256'],
  ].join('\n')

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256(canonicalRequest),
  ].join('\n')

  const signingKey = await getSignatureKey(auth.secretAccessKey, dateStamp, auth.region, service)
  const signatureBuffer = await hmacSHA256(signingKey, stringToSign)
  const signature = arrayBufferToHex(signatureBuffer)

  headers['Authorization'] = `AWS4-HMAC-SHA256 Credential=${auth.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

  return headers
}

async function s3Request(
  auth: AWSS3Auth,
  method: string,
  objectKey = '',
  queryString = '',
  body = '',
  extraHeaders: Record<string, string> = {},
): Promise<unknown> {
  const host = `${auth.bucket}.s3.${auth.region}.amazonaws.com`
  const path = `/${encodeURIComponent(objectKey).replace(/%2F/g, '/')}`

  const headers: Record<string, string> = {
    'host': host,
    ...extraHeaders,
  }

  const signedHeaders = await signRequest(auth, method, path, queryString, headers, body)

  const url = `https://${host}${path}${queryString ? `?${queryString}` : ''}`
  const options: RequestInit = {
    method,
    headers: signedHeaders,
  }
  if (body && (method === 'PUT' || method === 'POST')) {
    options.body = body
  }

  const response = await fetch(url, options)
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`AWS S3 error (${response.status}): ${error}`)
  }

  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('xml') || contentType.includes('text/xml')) {
    const text = await response.text()
    return parseSimpleXML(text)
  }
  if (contentType.includes('json')) {
    return response.json()
  }
  return { body: await response.text(), contentType }
}

/**
 * Minimal XML parser for S3 responses. Extracts key elements without a full DOM parser.
 */
function parseSimpleXML(xml: string): Record<string, unknown> {
  const result: Record<string, unknown> = {}

  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/g
  const objects: Record<string, string>[] = []
  let match

  while ((match = contentsRegex.exec(xml)) !== null) {
    const content = match[1]
    const obj: Record<string, string> = {}
    const fieldRegex = /<(\w+)>([\s\S]*?)<\/\1>/g
    let fieldMatch
    while ((fieldMatch = fieldRegex.exec(content)) !== null) {
      obj[fieldMatch[1]] = fieldMatch[2]
    }
    objects.push(obj)
  }

  if (objects.length > 0) {
    result.Contents = objects
  }

  const truncatedMatch = /<IsTruncated>(true|false)<\/IsTruncated>/.exec(xml)
  if (truncatedMatch) result.IsTruncated = truncatedMatch[1] === 'true'

  const keyCountMatch = /<KeyCount>(\d+)<\/KeyCount>/.exec(xml)
  if (keyCountMatch) result.KeyCount = parseInt(keyCountMatch[1], 10)

  const nameMatch = /<Name>([\s\S]*?)<\/Name>/.exec(xml)
  if (nameMatch) result.Name = nameMatch[1]

  const prefixMatch = /<Prefix>([\s\S]*?)<\/Prefix>/.exec(xml)
  if (prefixMatch) result.Prefix = prefixMatch[1]

  const nextTokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)
  if (nextTokenMatch) result.NextContinuationToken = nextTokenMatch[1]

  const commonPrefixesRegex = /<CommonPrefixes><Prefix>([\s\S]*?)<\/Prefix><\/CommonPrefixes>/g
  const prefixes: string[] = []
  while ((match = commonPrefixesRegex.exec(xml)) !== null) {
    prefixes.push(match[1])
  }
  if (prefixes.length > 0) result.CommonPrefixes = prefixes

  if (Object.keys(result).length === 0) {
    result.raw = xml
  }

  return result
}

const listObjectsAction = createAction({
  name: 'list_objects',
  displayName: 'List Objects',
  description: 'List objects in the S3 bucket using ListObjectsV2',
  requireAuth: true,
  props: {
    prefix: Property.ShortText({ displayName: 'Prefix', description: 'Filter objects by prefix (e.g., folder/)', required: false }),
    maxKeys: Property.Number({ displayName: 'Max Keys', required: false, defaultValue: 1000 }),
    delimiter: Property.ShortText({ displayName: 'Delimiter', description: 'Delimiter for grouping (e.g., /)', required: false }),
    continuationToken: Property.ShortText({ displayName: 'Continuation Token', description: 'Token for pagination', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSS3Auth
    const { prefix, maxKeys, delimiter, continuationToken } = context.propsValue as unknown as {
      prefix?: string; maxKeys?: number; delimiter?: string; continuationToken?: string
    }
    const params = new URLSearchParams()
    params.set('list-type', '2')
    if (prefix) params.set('prefix', prefix)
    if (maxKeys) params.set('max-keys', String(maxKeys))
    if (delimiter) params.set('delimiter', delimiter)
    if (continuationToken) params.set('continuation-token', continuationToken)
    return s3Request(auth, 'GET', '', params.toString())
  },
})

const getObjectAction = createAction({
  name: 'get_object',
  displayName: 'Get Object',
  description: 'Download an object from the S3 bucket and return its content',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Object Key', description: 'The key (path) of the object to retrieve', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSS3Auth
    const { key } = context.propsValue as unknown as { key: string }
    return s3Request(auth, 'GET', key)
  },
})

const putObjectAction = createAction({
  name: 'put_object',
  displayName: 'Put Object',
  description: 'Upload a text or JSON object to the S3 bucket',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Object Key', description: 'The key (path) for the uploaded object', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'The content to upload (text or JSON)', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'application/octet-stream' }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSS3Auth
    const { key, content, contentType } = context.propsValue as unknown as { key: string; content: string; contentType?: string }
    const ct = contentType || 'application/octet-stream'
    await s3Request(auth, 'PUT', key, '', content, { 'content-type': ct })
    return { success: true, key, bucket: auth.bucket }
  },
})

const deleteObjectAction = createAction({
  name: 'delete_object',
  displayName: 'Delete Object',
  description: 'Delete an object from the S3 bucket',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Object Key', description: 'The key (path) of the object to delete', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSS3Auth
    const { key } = context.propsValue as unknown as { key: string }
    await s3Request(auth, 'DELETE', key)
    return { success: true, deleted: key, bucket: auth.bucket }
  },
})

const headObjectAction = createAction({
  name: 'head_object',
  displayName: 'Head Object',
  description: 'Get metadata of an object without downloading its content',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Object Key', description: 'The key (path) of the object', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSS3Auth
    const { key } = context.propsValue as unknown as { key: string }
    const host = `${auth.bucket}.s3.${auth.region}.amazonaws.com`
    const path = `/${encodeURIComponent(key).replace(/%2F/g, '/')}`
    const headers: Record<string, string> = { 'host': host }
    const signedHeaders = await signRequest(auth, 'HEAD', path, '', headers, '')
    const response = await fetch(`https://${host}${path}`, { method: 'HEAD', headers: signedHeaders })
    if (!response.ok) {
      throw new Error(`AWS S3 error (${response.status}): HEAD failed for ${key}`)
    }
    return {
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
      lastModified: response.headers.get('last-modified'),
      eTag: response.headers.get('etag'),
    }
  },
})

export const awsS3 = createPiece({
  displayName: 'AWS S3',
  description: 'Amazon Simple Storage Service for scalable cloud object storage',
  logoUrl: 'https://cdn.activepieces.com/pieces/aws-s3.png',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your AWS S3 credentials',
    required: true,
    props: {
      accessKeyId: Property.ShortText({ displayName: 'Access Key ID', required: true }),
      secretAccessKey: PieceAuth.SecretText({ displayName: 'Secret Access Key', required: true }),
      region: Property.ShortText({ displayName: 'Region', description: 'AWS region (e.g., us-east-1)', required: true, defaultValue: 'us-east-1' }),
      bucket: Property.ShortText({ displayName: 'Bucket Name', required: true }),
    },
  }),
  actions: [listObjectsAction, getObjectAction, putObjectAction, deleteObjectAction, headObjectAction],
  triggers: [],
})
