import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AzureBlobAuth = {
  accountName: string
  accountKey: string
}

const API_VERSION = '2023-11-03'

function base64Decode(b64: string): ArrayBuffer {
  const binaryString = atob(b64)
  const bytes = new Uint8Array(binaryString.length)
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i)
  }
  return bytes.buffer
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

async function hmacSha256(keyBuffer: ArrayBuffer, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message))
}

function getCanonicalizedHeaders(headers: Record<string, string>): string {
  const msHeaders = Object.entries(headers)
    .filter(([key]) => key.startsWith('x-ms-'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
  return msHeaders.join('\n')
}

function getCanonicalizedResource(accountName: string, path: string, queryParams?: URLSearchParams): string {
  let resource = `/${accountName}${path}`
  if (queryParams) {
    const entries: [string, string][] = []
    queryParams.forEach((value, key) => { entries.push([key, value]) })
    entries.sort(([a], [b]) => a.localeCompare(b))
    for (let i = 0; i < entries.length; i++) {
      resource += `\n${entries[i][0]}:${entries[i][1]}`
    }
  }
  return resource
}

async function signRequest(
  auth: AzureBlobAuth,
  method: string,
  path: string,
  headers: Record<string, string>,
  queryParams?: URLSearchParams,
  contentLength?: number,
  contentType?: string,
): Promise<string> {
  const canonicalizedHeaders = getCanonicalizedHeaders(headers)
  const canonicalizedResource = getCanonicalizedResource(auth.accountName, path, queryParams)

  const stringToSign = [
    method,                        // VERB
    '',                            // Content-Encoding
    '',                            // Content-Language
    contentLength ? String(contentLength) : '', // Content-Length
    '',                            // Content-MD5
    contentType || '',             // Content-Type
    '',                            // Date
    '',                            // If-Modified-Since
    '',                            // If-Match
    '',                            // If-None-Match
    '',                            // If-Unmodified-Since
    '',                            // Range
    canonicalizedHeaders,          // CanonicalizedHeaders
    canonicalizedResource,         // CanonicalizedResource
  ].join('\n')

  const keyBuffer = base64Decode(auth.accountKey)
  const signatureBuffer = await hmacSha256(keyBuffer, stringToSign)
  return arrayBufferToBase64(signatureBuffer)
}

async function azureRequest(
  auth: AzureBlobAuth,
  path: string,
  method = 'GET',
  queryParams?: URLSearchParams,
  body?: string | ArrayBuffer,
  contentType?: string,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; headers: Record<string, string>; body: unknown }> {
  const date = new Date().toUTCString()
  const headers: Record<string, string> = {
    'x-ms-date': date,
    'x-ms-version': API_VERSION,
    ...extraHeaders,
  }

  const contentLength = body ? (typeof body === 'string' ? new TextEncoder().encode(body).byteLength : body.byteLength) : undefined
  const signature = await signRequest(auth, method, path, headers, queryParams, contentLength, contentType)
  const requestHeaders: Record<string, string> = {
    ...headers,
    'Authorization': `SharedKey ${auth.accountName}:${signature}`,
  }
  if (contentType) requestHeaders['Content-Type'] = contentType
  if (contentLength !== undefined) requestHeaders['Content-Length'] = String(contentLength)

  const baseUrl = `https://${auth.accountName}.blob.core.windows.net`
  const queryString = queryParams?.toString()
  const url = queryString ? `${baseUrl}${path}?${queryString}` : `${baseUrl}${path}`

  const response = await fetch(url, {
    method,
    headers: requestHeaders,
    ...(body ? { body } : {}),
  })

  const responseHeaders: Record<string, string> = {}
  response.headers.forEach((value, key) => { responseHeaders[key] = value })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`Azure Blob Storage error (${response.status}): ${errorText}`)
  }

  const responseContentType = response.headers.get('content-type') || ''
  if (responseContentType.includes('application/xml') || responseContentType.includes('text/xml')) {
    return { status: response.status, headers: responseHeaders, body: await response.text() }
  }
  if (responseContentType.includes('application/json')) {
    return { status: response.status, headers: responseHeaders, body: await response.json() }
  }
  if (response.status === 201 || response.status === 202 || response.status === 204) {
    return { status: response.status, headers: responseHeaders, body: { success: true } }
  }
  return { status: response.status, headers: responseHeaders, body: await response.text() }
}

const listContainersAction = createAction({
  name: 'list_containers',
  displayName: 'List Containers',
  description: 'List all blob containers in the storage account',
  requireAuth: true,
  props: {
    prefix: Property.ShortText({ displayName: 'Prefix', description: 'Filter containers by prefix', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { prefix } = context.propsValue as unknown as { prefix?: string }
    const params = new URLSearchParams({ comp: 'list' })
    if (prefix) params.set('prefix', prefix)
    return azureRequest(auth, '/', 'GET', params)
  },
})

const createContainerAction = createAction({
  name: 'create_container',
  displayName: 'Create Container',
  description: 'Create a new blob container',
  requireAuth: true,
  props: {
    containerName: Property.ShortText({ displayName: 'Container Name', required: true }),
    publicAccess: Property.StaticDropdown({
      displayName: 'Public Access Level',
      required: false,
      defaultValue: '',
      options: { options: [
        { label: 'None (private)', value: '' },
        { label: 'Blob (read access to blobs)', value: 'blob' },
        { label: 'Container (read + list access)', value: 'container' },
      ] },
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { containerName, publicAccess } = context.propsValue as unknown as { containerName: string; publicAccess?: string }
    const params = new URLSearchParams({ restype: 'container' })
    const extraHeaders: Record<string, string> = {}
    if (publicAccess) extraHeaders['x-ms-blob-public-access'] = publicAccess
    return azureRequest(auth, `/${containerName}`, 'PUT', params, undefined, undefined, extraHeaders)
  },
})

const listBlobsAction = createAction({
  name: 'list_blobs',
  displayName: 'List Blobs',
  description: 'List blobs in a container',
  requireAuth: true,
  props: {
    containerName: Property.ShortText({ displayName: 'Container Name', required: true }),
    prefix: Property.ShortText({ displayName: 'Prefix', description: 'Filter blobs by prefix', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { containerName, prefix, maxResults } = context.propsValue as unknown as {
      containerName: string; prefix?: string; maxResults?: number
    }
    const params = new URLSearchParams({ restype: 'container', comp: 'list' })
    if (prefix) params.set('prefix', prefix)
    if (maxResults) params.set('maxresults', String(maxResults))
    return azureRequest(auth, `/${containerName}`, 'GET', params)
  },
})

const uploadBlobAction = createAction({
  name: 'upload_blob',
  displayName: 'Upload Blob',
  description: 'Upload content as a block blob',
  requireAuth: true,
  props: {
    containerName: Property.ShortText({ displayName: 'Container Name', required: true }),
    blobName: Property.ShortText({ displayName: 'Blob Name', description: 'Full path including any virtual directories (e.g., folder/file.txt)', required: true }),
    content: Property.LongText({ displayName: 'Content', description: 'The content to upload', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'application/octet-stream' }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { containerName, blobName, content, contentType } = context.propsValue as unknown as {
      containerName: string; blobName: string; content: string; contentType?: string
    }
    return azureRequest(
      auth,
      `/${containerName}/${blobName}`,
      'PUT',
      undefined,
      content,
      contentType || 'application/octet-stream',
      { 'x-ms-blob-type': 'BlockBlob' },
    )
  },
})

const downloadBlobAction = createAction({
  name: 'download_blob',
  displayName: 'Download Blob',
  description: 'Download a blob and return its content as text',
  requireAuth: true,
  props: {
    containerName: Property.ShortText({ displayName: 'Container Name', required: true }),
    blobName: Property.ShortText({ displayName: 'Blob Name', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { containerName, blobName } = context.propsValue as unknown as { containerName: string; blobName: string }
    const date = new Date().toUTCString()
    const path = `/${containerName}/${blobName}`
    const headers: Record<string, string> = {
      'x-ms-date': date,
      'x-ms-version': API_VERSION,
    }
    const signature = await signRequest(auth, 'GET', path, headers)
    const url = `https://${auth.accountName}.blob.core.windows.net${path}`
    const response = await fetch(url, {
      headers: {
        ...headers,
        'Authorization': `SharedKey ${auth.accountName}:${signature}`,
      },
    })
    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(`Azure Blob Storage error (${response.status}): ${errorText}`)
    }
    const responseHeaders: Record<string, string> = {}
    response.headers.forEach((value, key) => { responseHeaders[key] = value })
    const text = await response.text()
    return { content: text, headers: responseHeaders }
  },
})

const deleteBlobAction = createAction({
  name: 'delete_blob',
  displayName: 'Delete Blob',
  description: 'Delete a blob from a container',
  requireAuth: true,
  props: {
    containerName: Property.ShortText({ displayName: 'Container Name', required: true }),
    blobName: Property.ShortText({ displayName: 'Blob Name', required: true }),
    deleteSnapshots: Property.StaticDropdown({
      displayName: 'Delete Snapshots',
      required: false,
      defaultValue: 'include',
      options: { options: [
        { label: 'Include (delete blob and snapshots)', value: 'include' },
        { label: 'Only (delete only snapshots)', value: 'only' },
      ] },
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { containerName, blobName, deleteSnapshots } = context.propsValue as unknown as {
      containerName: string; blobName: string; deleteSnapshots?: string
    }
    const extraHeaders: Record<string, string> = {}
    if (deleteSnapshots) extraHeaders['x-ms-delete-snapshots'] = deleteSnapshots
    return azureRequest(auth, `/${containerName}/${blobName}`, 'DELETE', undefined, undefined, undefined, extraHeaders)
  },
})

const getBlobPropertiesAction = createAction({
  name: 'get_blob_properties',
  displayName: 'Get Blob Properties',
  description: 'Get properties and metadata of a blob',
  requireAuth: true,
  props: {
    containerName: Property.ShortText({ displayName: 'Container Name', required: true }),
    blobName: Property.ShortText({ displayName: 'Blob Name', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { containerName, blobName } = context.propsValue as unknown as { containerName: string; blobName: string }
    const date = new Date().toUTCString()
    const path = `/${containerName}/${blobName}`
    const headers: Record<string, string> = {
      'x-ms-date': date,
      'x-ms-version': API_VERSION,
    }
    const signature = await signRequest(auth, 'HEAD', path, headers)
    const url = `https://${auth.accountName}.blob.core.windows.net${path}`
    const response = await fetch(url, {
      method: 'HEAD',
      headers: {
        ...headers,
        'Authorization': `SharedKey ${auth.accountName}:${signature}`,
      },
    })
    if (!response.ok) {
      throw new Error(`Azure Blob Storage error (${response.status}): ${response.statusText}`)
    }
    const properties: Record<string, string> = {}
    response.headers.forEach((value, key) => { properties[key] = value })
    return { properties }
  },
})

const copyBlobAction = createAction({
  name: 'copy_blob',
  displayName: 'Copy Blob',
  description: 'Copy a blob to a new location within the storage account',
  requireAuth: true,
  props: {
    sourceContainer: Property.ShortText({ displayName: 'Source Container', required: true }),
    sourceBlob: Property.ShortText({ displayName: 'Source Blob Name', required: true }),
    destContainer: Property.ShortText({ displayName: 'Destination Container', required: true }),
    destBlob: Property.ShortText({ displayName: 'Destination Blob Name', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureBlobAuth
    const { sourceContainer, sourceBlob, destContainer, destBlob } = context.propsValue as unknown as {
      sourceContainer: string; sourceBlob: string; destContainer: string; destBlob: string
    }
    const copySource = `https://${auth.accountName}.blob.core.windows.net/${sourceContainer}/${sourceBlob}`
    return azureRequest(
      auth,
      `/${destContainer}/${destBlob}`,
      'PUT',
      undefined,
      undefined,
      undefined,
      { 'x-ms-copy-source': copySource },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Azure Blob Storage',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Request path (e.g., /mycontainer/myblob)', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'PUT', value: 'PUT' },
        { label: 'DELETE', value: 'DELETE' },
        { label: 'HEAD', value: 'HEAD' },
      ] },
    }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    headers: Property.Object({ displayName: 'Extra Headers', description: 'Additional x-ms-* headers', required: false }),
  },
  async run(context) {
    const { path, method, queryParams, body, headers } = context.propsValue as any
    const auth = context.auth as unknown as AzureBlobAuth
    const params = queryParams ? new URLSearchParams(queryParams as Record<string, string>) : undefined
    return azureRequest(auth, path, method, params, body || undefined, undefined, headers as Record<string, string> | undefined)
  },
})

export const azureBlobStorage = createPiece({
  displayName: 'Azure Blob Storage',
  description: 'Cloud object storage — manage containers, upload, download, and manage blobs',
  logoUrl: 'https://weavz.io/integrations/azure-blob-storage.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Azure Storage account credentials',
    required: true,
    props: {
      accountName: Property.ShortText({
        displayName: 'Account Name',
        description: 'Azure Storage account name',
        required: true,
      }),
      accountKey: PieceAuth.SecretText({
        displayName: 'Account Key',
        description: 'Storage account access key (Base64-encoded, found in Azure Portal > Access Keys)',
        required: true,
      }),
    },
  }),
  actions: [
    listContainersAction,
    createContainerAction,
    listBlobsAction,
    uploadBlobAction,
    downloadBlobAction,
    deleteBlobAction,
    getBlobPropertiesAction,
    copyBlobAction,
    customApiCallAction,
  ],
  triggers: [],
})
