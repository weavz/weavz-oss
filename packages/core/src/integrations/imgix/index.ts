import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.imgix.com/api/v1'

type ImgixAuth = {
  apiKey: string
  sourceDomain?: string
  secureUrlToken?: string
}
type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function imgixRequest(auth: ImgixAuth, path: string, method = 'GET', body?: JsonObject, queryParams?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiKey}`,
    Accept: 'application/vnd.api+json',
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/vnd.api+json'
    requestBody = JSON.stringify(body)
  }
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Imgix API error (${response.status}): ${payload?.errors?.[0]?.detail ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

function md5(input: string): string {
  function rotateLeft(value: number, shift: number) {
    return (value << shift) | (value >>> (32 - shift))
  }
  function addUnsigned(a: number, b: number) {
    const a4 = a & 0x40000000
    const b4 = b & 0x40000000
    const a8 = a & 0x80000000
    const b8 = b & 0x80000000
    const result = (a & 0x3fffffff) + (b & 0x3fffffff)
    if (a4 & b4) return result ^ 0x80000000 ^ a8 ^ b8
    if (a4 | b4) return (result & 0x40000000) ? result ^ 0xc0000000 ^ a8 ^ b8 : result ^ 0x40000000 ^ a8 ^ b8
    return result ^ a8 ^ b8
  }
  function f(x: number, y: number, z: number) { return (x & y) | ((~x) & z) }
  function g(x: number, y: number, z: number) { return (x & z) | (y & (~z)) }
  function h(x: number, y: number, z: number) { return x ^ y ^ z }
  function i(x: number, y: number, z: number) { return y ^ (x | (~z)) }
  function transform(fn: (x: number, y: number, z: number) => number, a: number, b: number, c: number, d: number, x: number, s: number, ac: number) {
    return addUnsigned(rotateLeft(addUnsigned(addUnsigned(a, fn(b, c, d)), addUnsigned(x, ac)), s), b)
  }
  function utf8(value: string) {
    return unescape(encodeURIComponent(value))
  }
  function words(value: string) {
    const length = value.length
    const wordCount = (((length + 8) - ((length + 8) % 64)) / 64 + 1) * 16
    const wordArray = new Array<number>(wordCount).fill(0)
    let bytePosition = 0
    for (let i = 0; i < length; i += 1) {
      const wordIndex = (bytePosition - (bytePosition % 4)) / 4
      wordArray[wordIndex] |= value.charCodeAt(i) << ((bytePosition % 4) * 8)
      bytePosition += 1
    }
    const wordIndex = (bytePosition - (bytePosition % 4)) / 4
    wordArray[wordIndex] |= 0x80 << ((bytePosition % 4) * 8)
    wordArray[wordCount - 2] = length << 3
    wordArray[wordCount - 1] = length >>> 29
    return wordArray
  }
  function wordToHex(value: number) {
    let hex = ''
    for (let i = 0; i <= 3; i += 1) {
      hex += (`0${((value >>> (i * 8)) & 255).toString(16)}`).slice(-2)
    }
    return hex
  }

  const x = words(utf8(input))
  let a = 0x67452301
  let b = 0xefcdab89
  let c = 0x98badcfe
  let d = 0x10325476

  for (let k = 0; k < x.length; k += 16) {
    const aa = a
    const bb = b
    const cc = c
    const dd = d

    a = transform(f, a, b, c, d, x[k + 0], 7, 0xd76aa478); d = transform(f, d, a, b, c, x[k + 1], 12, 0xe8c7b756)
    c = transform(f, c, d, a, b, x[k + 2], 17, 0x242070db); b = transform(f, b, c, d, a, x[k + 3], 22, 0xc1bdceee)
    a = transform(f, a, b, c, d, x[k + 4], 7, 0xf57c0faf); d = transform(f, d, a, b, c, x[k + 5], 12, 0x4787c62a)
    c = transform(f, c, d, a, b, x[k + 6], 17, 0xa8304613); b = transform(f, b, c, d, a, x[k + 7], 22, 0xfd469501)
    a = transform(f, a, b, c, d, x[k + 8], 7, 0x698098d8); d = transform(f, d, a, b, c, x[k + 9], 12, 0x8b44f7af)
    c = transform(f, c, d, a, b, x[k + 10], 17, 0xffff5bb1); b = transform(f, b, c, d, a, x[k + 11], 22, 0x895cd7be)
    a = transform(f, a, b, c, d, x[k + 12], 7, 0x6b901122); d = transform(f, d, a, b, c, x[k + 13], 12, 0xfd987193)
    c = transform(f, c, d, a, b, x[k + 14], 17, 0xa679438e); b = transform(f, b, c, d, a, x[k + 15], 22, 0x49b40821)

    a = transform(g, a, b, c, d, x[k + 1], 5, 0xf61e2562); d = transform(g, d, a, b, c, x[k + 6], 9, 0xc040b340)
    c = transform(g, c, d, a, b, x[k + 11], 14, 0x265e5a51); b = transform(g, b, c, d, a, x[k + 0], 20, 0xe9b6c7aa)
    a = transform(g, a, b, c, d, x[k + 5], 5, 0xd62f105d); d = transform(g, d, a, b, c, x[k + 10], 9, 0x02441453)
    c = transform(g, c, d, a, b, x[k + 15], 14, 0xd8a1e681); b = transform(g, b, c, d, a, x[k + 4], 20, 0xe7d3fbc8)
    a = transform(g, a, b, c, d, x[k + 9], 5, 0x21e1cde6); d = transform(g, d, a, b, c, x[k + 14], 9, 0xc33707d6)
    c = transform(g, c, d, a, b, x[k + 3], 14, 0xf4d50d87); b = transform(g, b, c, d, a, x[k + 8], 20, 0x455a14ed)
    a = transform(g, a, b, c, d, x[k + 13], 5, 0xa9e3e905); d = transform(g, d, a, b, c, x[k + 2], 9, 0xfcefa3f8)
    c = transform(g, c, d, a, b, x[k + 7], 14, 0x676f02d9); b = transform(g, b, c, d, a, x[k + 12], 20, 0x8d2a4c8a)

    a = transform(h, a, b, c, d, x[k + 5], 4, 0xfffa3942); d = transform(h, d, a, b, c, x[k + 8], 11, 0x8771f681)
    c = transform(h, c, d, a, b, x[k + 11], 16, 0x6d9d6122); b = transform(h, b, c, d, a, x[k + 14], 23, 0xfde5380c)
    a = transform(h, a, b, c, d, x[k + 1], 4, 0xa4beea44); d = transform(h, d, a, b, c, x[k + 4], 11, 0x4bdecfa9)
    c = transform(h, c, d, a, b, x[k + 7], 16, 0xf6bb4b60); b = transform(h, b, c, d, a, x[k + 10], 23, 0xbebfbc70)
    a = transform(h, a, b, c, d, x[k + 13], 4, 0x289b7ec6); d = transform(h, d, a, b, c, x[k + 0], 11, 0xeaa127fa)
    c = transform(h, c, d, a, b, x[k + 3], 16, 0xd4ef3085); b = transform(h, b, c, d, a, x[k + 6], 23, 0x04881d05)
    a = transform(h, a, b, c, d, x[k + 9], 4, 0xd9d4d039); d = transform(h, d, a, b, c, x[k + 12], 11, 0xe6db99e5)
    c = transform(h, c, d, a, b, x[k + 15], 16, 0x1fa27cf8); b = transform(h, b, c, d, a, x[k + 2], 23, 0xc4ac5665)

    a = transform(i, a, b, c, d, x[k + 0], 6, 0xf4292244); d = transform(i, d, a, b, c, x[k + 7], 10, 0x432aff97)
    c = transform(i, c, d, a, b, x[k + 14], 15, 0xab9423a7); b = transform(i, b, c, d, a, x[k + 5], 21, 0xfc93a039)
    a = transform(i, a, b, c, d, x[k + 12], 6, 0x655b59c3); d = transform(i, d, a, b, c, x[k + 3], 10, 0x8f0ccc92)
    c = transform(i, c, d, a, b, x[k + 10], 15, 0xffeff47d); b = transform(i, b, c, d, a, x[k + 1], 21, 0x85845dd1)
    a = transform(i, a, b, c, d, x[k + 8], 6, 0x6fa87e4f); d = transform(i, d, a, b, c, x[k + 15], 10, 0xfe2ce6e0)
    c = transform(i, c, d, a, b, x[k + 6], 15, 0xa3014314); b = transform(i, b, c, d, a, x[k + 13], 21, 0x4e0811a1)
    a = transform(i, a, b, c, d, x[k + 4], 6, 0xf7537e82); d = transform(i, d, a, b, c, x[k + 11], 10, 0xbd3af235)
    c = transform(i, c, d, a, b, x[k + 2], 15, 0x2ad7d2bb); b = transform(i, b, c, d, a, x[k + 9], 21, 0xeb86d391)

    a = addUnsigned(a, aa)
    b = addUnsigned(b, bb)
    c = addUnsigned(c, cc)
    d = addUnsigned(d, dd)
  }

  return `${wordToHex(a)}${wordToHex(b)}${wordToHex(c)}${wordToHex(d)}`.toLowerCase()
}

const listSourcesAction = createAction({
  name: 'list_sources',
  displayName: 'List Sources',
  description: 'List Imgix Sources visible to the Management API key.',
  requireAuth: true,
  props: {
    pageLimit: Property.Number({ displayName: 'Page Limit', required: false, defaultValue: 25 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { pageLimit?: number; pageCursor?: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, '/sources', 'GET', undefined, {
      'page[limit]': props.pageLimit ?? 25,
      'page[cursor]': props.pageCursor,
    })
  },
})

const getSourceAction = createAction({
  name: 'get_source',
  displayName: 'Get Source',
  description: 'Get one Imgix Source by source ID.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, `/sources/${encodeSegment(props.sourceId)}`)
  },
})

const listAssetsAction = createAction({
  name: 'list_assets',
  displayName: 'List Assets',
  description: 'List assets in Imgix Asset Manager for a Source.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    pageLimit: Property.Number({ displayName: 'Page Limit', required: false, defaultValue: 20 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Example: -date_created', required: false }),
    filename: Property.ShortText({ displayName: 'Filename Filter', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; pageLimit?: number; pageCursor?: string; sort?: string; filename?: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, `/assets/${encodeSegment(props.sourceId)}`, 'GET', undefined, {
      'page[limit]': props.pageLimit ?? 20,
      'page[cursor]': props.pageCursor,
      sort: props.sort,
      'filter[filename]': props.filename,
    })
  },
})

const getAssetAction = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get details for one Imgix asset by Source ID and asset path.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    assetPath: Property.ShortText({ displayName: 'Asset Path', description: 'Path within the source, for example images/hero.jpg.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; assetPath: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, `/assets/${encodeSegment(props.sourceId)}/${props.assetPath.split('/').map(encodeSegment).join('/')}`)
  },
})

const updateAssetMetadataAction = createAction({
  name: 'update_asset_metadata',
  displayName: 'Update Asset Metadata',
  description: 'Update Imgix Asset Manager categories and custom fields for one asset.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    assetPath: Property.ShortText({ displayName: 'Asset Path', required: true }),
    categories: Property.Array({ displayName: 'Categories', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Object of custom field names to values.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; assetPath: string; categories?: string[]; customFields?: JsonObject }
    return imgixRequest(
      context.auth as unknown as ImgixAuth,
      `/assets/${encodeSegment(props.sourceId)}/${props.assetPath.split('/').map(encodeSegment).join('/')}`,
      'PATCH',
      {
        data: {
          type: 'assets',
          id: `${props.sourceId}/${props.assetPath}`,
          attributes: cleanObject({
            categories: props.categories,
            custom_fields: props.customFields,
          }),
        },
      },
    )
  },
})

const createUploadSessionAction = createAction({
  name: 'create_upload_session',
  displayName: 'Create Upload Session',
  description: 'Create an Imgix Asset Manager upload session. The response includes upload session details used by upload clients.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: true }),
    fileSize: Property.Number({ displayName: 'File Size Bytes', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; filename: string; fileSize?: number; contentType?: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, `/sources/${encodeSegment(props.sourceId)}/upload-sessions`, 'POST', {
      data: {
        type: 'asset_uploads',
        attributes: cleanObject({
          filename: props.filename,
          file_size: props.fileSize,
          content_type: props.contentType,
        }),
      },
    })
  },
})

const closeUploadSessionAction = createAction({
  name: 'close_upload_session',
  displayName: 'Close Upload Session',
  description: 'Close an Imgix upload session after all upload chunks have been sent.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    uploadSessionId: Property.ShortText({ displayName: 'Upload Session ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; uploadSessionId: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, `/sources/${encodeSegment(props.sourceId)}/upload-sessions/close/${encodeSegment(props.uploadSessionId)}`, 'POST')
  },
})

const cancelUploadSessionAction = createAction({
  name: 'cancel_upload_session',
  displayName: 'Cancel Upload Session',
  description: 'Cancel one Imgix upload session. Requires a matching confirmation value.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    uploadSessionId: Property.ShortText({ displayName: 'Upload Session ID', required: true }),
    confirmUploadSessionId: Property.ShortText({ displayName: 'Confirm Upload Session ID', description: 'Must exactly match Upload Session ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; uploadSessionId: string; confirmUploadSessionId: string }
    if (props.uploadSessionId !== props.confirmUploadSessionId) throw new Error('Confirm Upload Session ID must exactly match Upload Session ID.')
    return imgixRequest(context.auth as unknown as ImgixAuth, `/sources/${encodeSegment(props.sourceId)}/upload-sessions/cancel/${encodeSegment(props.uploadSessionId)}`, 'DELETE')
  },
})

const unpublishAssetAction = createAction({
  name: 'unpublish_asset',
  displayName: 'Unpublish Asset',
  description: 'Unpublish an Imgix asset URL. Requires exact URL confirmation because this stops the URL from being served.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    assetUrl: Property.LongText({ displayName: 'Asset URL', required: true }),
    confirmAssetUrl: Property.LongText({ displayName: 'Confirm Asset URL', description: 'Must exactly match Asset URL.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; assetUrl: string; confirmAssetUrl: string }
    if (props.assetUrl !== props.confirmAssetUrl) throw new Error('Confirm Asset URL must exactly match Asset URL.')
    return imgixRequest(context.auth as unknown as ImgixAuth, '/unpublish', 'POST', {
      data: {
        type: 'unpublishes',
        attributes: {
          url: props.assetUrl,
          source_id: props.sourceId,
        },
      },
    })
  },
})

const publishAssetAction = createAction({
  name: 'publish_asset',
  displayName: 'Publish Asset',
  description: 'Publish a previously unpublished Imgix asset URL.',
  requireAuth: true,
  props: {
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    assetUrl: Property.LongText({ displayName: 'Asset URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { sourceId: string; assetUrl: string }
    return imgixRequest(context.auth as unknown as ImgixAuth, '/publish', 'POST', {
      data: {
        type: 'publishes',
        attributes: {
          url: props.assetUrl,
          source_id: props.sourceId,
        },
      },
    })
  },
})

const generateRenderingUrlAction = createAction({
  name: 'generate_rendering_url',
  displayName: 'Generate Rendering URL',
  description: 'Generate an Imgix rendering URL with optional transformations and a Secure URL signature.',
  requireAuth: true,
  props: {
    sourceDomain: Property.ShortText({ displayName: 'Source Domain', description: 'Defaults to the connection Source Domain.', required: false }),
    assetPath: Property.ShortText({ displayName: 'Asset Path', required: true }),
    transformations: Property.Json({ displayName: 'Transformations', description: 'Rendering API query parameters as a JSON object, e.g. {"w": 800, "fm": "webp"}.', required: false }),
    expiresAtUnix: Property.Number({ displayName: 'Expires At Unix Time', description: 'Optional expiring URL timestamp. Adds expires parameter before signing.', required: false }),
    requireSignature: Property.Checkbox({ displayName: 'Require Signature', description: 'Fail if no Secure URL token is configured.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { sourceDomain?: string; assetPath: string; transformations?: JsonObject; expiresAtUnix?: number; requireSignature?: boolean }
    const auth = context.auth as unknown as ImgixAuth
    const domain = (props.sourceDomain || auth.sourceDomain || '').replace(/^https?:\/\//, '').replace(/\/+$/, '')
    if (!domain) throw new Error('Source Domain is required in the action or connection.')
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(props.transformations ?? {})) {
      if (hasValue(value)) params.set(key, String(value))
    }
    if (hasValue(props.expiresAtUnix)) params.set('expires', String(props.expiresAtUnix))
    const path = `/${props.assetPath.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`
    if (auth.secureUrlToken) {
      const query = params.toString()
      const signatureBase = `${auth.secureUrlToken}${path}${query ? `?${query}` : ''}`
      params.set('s', md5(signatureBase))
    } else if (props.requireSignature) {
      throw new Error('Secure URL token is required to generate a signed Imgix URL.')
    }
    const query = params.toString()
    return {
      url: `https://${domain}${path}${query ? `?${query}` : ''}`,
      signed: Boolean(auth.secureUrlToken),
    }
  },
})

export const imgix = createPiece({
  displayName: 'Imgix',
  description: 'Image and video transformation, asset management, and secure rendering URLs',
  logoUrl: 'https://weavz.io/integrations/imgix.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Imgix Management API key. Optional source domain and secure token enable rendering URL generation.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'Management API Key', required: true }),
      sourceDomain: Property.ShortText({ displayName: 'Source Domain', description: 'Example: assets.imgix.net', required: false }),
      secureUrlToken: PieceAuth.SecretText({ displayName: 'Secure URL Token', description: 'Optional token used to sign rendering URLs.', required: false }),
    },
  }),
  actions: [
    listSourcesAction,
    getSourceAction,
    listAssetsAction,
    getAssetAction,
    updateAssetMetadataAction,
    createUploadSessionAction,
    closeUploadSessionAction,
    cancelUploadSessionAction,
    publishAssetAction,
    unpublishAssetAction,
    generateRenderingUrlAction,
  ],
  triggers: [],
})
