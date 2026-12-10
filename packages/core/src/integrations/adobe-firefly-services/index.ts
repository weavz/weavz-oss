import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AdobeFireflyAuth = {
  clientId: string
  clientSecret?: string
  accessToken?: string
  scopes?: string
  tokenUrl?: string
  fireflyBaseUrl?: string
  photoshopBaseUrl?: string
}

type AdobeContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const TOKEN_URL = 'https://ims-na1.adobelogin.com/ims/token/v3'
const FIREFLY_BASE_URL = 'https://firefly-api.adobe.io'
const PHOTOSHOP_BASE_URL = 'https://image.adobe.io'
const DEFAULT_SCOPES = 'openid,AdobeID,session,additional_info,read_organizations,firefly_api,ff_apis'

const authMarkdown = `
## Adobe Firefly Services setup

Create OAuth Server-to-Server credentials in Adobe Developer Console for Firefly Services.

Provide the Client ID plus either a Client Secret, so Weavz can fetch 24-hour IMS access tokens, or an already issued access token. Firefly and Photoshop requests include both \`x-api-key\` and \`Authorization: Bearer <token>\`.
`

export const adobeFireflyServicesAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    clientId: PieceAuth.SecretText({
      displayName: 'Client ID',
      description: 'Adobe Developer Console Client ID / API key.',
      required: true,
    }),
    clientSecret: PieceAuth.SecretText({
      displayName: 'Client Secret',
      description: 'OAuth Server-to-Server client secret. Optional when an access token is provided directly.',
      required: false,
    }),
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'Optional existing Adobe IMS access token.',
      required: false,
    }),
    scopes: Property.ShortText({
      displayName: 'Scopes',
      description: 'Defaults to Firefly Services scopes documented by Adobe.',
      required: false,
    }),
    tokenUrl: Property.ShortText({
      displayName: 'Token URL',
      description: 'Optional override. Defaults to Adobe IMS token v3 endpoint.',
      required: false,
    }),
    fireflyBaseUrl: Property.ShortText({
      displayName: 'Firefly API Base URL',
      description: 'Optional override. Defaults to https://firefly-api.adobe.io.',
      required: false,
    }),
    photoshopBaseUrl: Property.ShortText({
      displayName: 'Photoshop API Base URL',
      description: 'Optional override. Defaults to https://image.adobe.io.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      if (connection.clientSecret) await accessToken(connection)
      else if (!connection.accessToken) throw new Error('Provide a Client Secret or Access Token.')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Adobe Firefly Services credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): AdobeFireflyAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: AdobeFireflyAuth }).props
    : auth as AdobeFireflyAuth | undefined
  if (!value?.clientId) throw new Error('Adobe Firefly Services Client ID is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function fireflyBaseUrl(auth: AdobeFireflyAuth): string {
  return (auth.fireflyBaseUrl || FIREFLY_BASE_URL).replace(/\/+$/, '')
}

function photoshopBaseUrl(auth: AdobeFireflyAuth): string {
  return (auth.photoshopBaseUrl || PHOTOSHOP_BASE_URL).replace(/\/+$/, '')
}

async function accessToken(auth: AdobeFireflyAuth): Promise<string> {
  if (auth.accessToken) return auth.accessToken
  if (!auth.clientSecret) throw new Error('Adobe Firefly Services client secret is required when no access token is provided.')

  const body = new URLSearchParams()
  body.set('grant_type', 'client_credentials')
  body.set('client_id', auth.clientId)
  body.set('client_secret', auth.clientSecret)
  body.set('scope', auth.scopes || DEFAULT_SCOPES)

  const response = await fetch(auth.tokenUrl || TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Adobe IMS token error (${response.status}): ${text}`)
  const json = JSON.parse(text)
  if (typeof json.access_token !== 'string') throw new Error('Adobe IMS token response did not include access_token.')
  return json.access_token
}

async function adobeRequest(
  auth: AdobeFireflyAuth,
  baseUrl: string,
  method: string,
  path: string,
  options: {
    queryParams?: Record<string, unknown>
    body?: Record<string, unknown> | Uint8Array
    contentType?: string
  } = {},
) {
  if (!path.startsWith('/')) throw new Error('Adobe API path must start with /')
  const token = await accessToken(auth)
  const isJson = options.body === undefined || !(options.body instanceof Uint8Array)
  let requestBody: BodyInit | undefined
  if (method !== 'GET') {
    requestBody = options.body instanceof Uint8Array
      ? options.body
      : JSON.stringify(options.body ?? {})
  }
  const response = await fetch(`${baseUrl}${appendQuery(path, options.queryParams)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'x-api-key': auth.clientId,
      ...(method === 'GET' ? {} : { 'Content-Type': options.contentType || (isJson ? 'application/json' : 'application/octet-stream') }),
    },
    ...(requestBody === undefined ? {} : { body: requestBody }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Adobe API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function imageBytes(base64: string): Uint8Array {
  const raw = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64
  const binary = atob(raw)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function imageGenerationBody(props: Record<string, unknown>) {
  const width = Number(props.width)
  const height = Number(props.height)
  const body = {
    ...objectValue(props.body),
    prompt: props.prompt,
    numVariations: props.numVariations,
    promptBiasingLocaleCode: props.promptBiasingLocaleCode,
    size: Number.isFinite(width) && Number.isFinite(height) ? { width, height } : undefined,
    style: objectValue(props.style),
  }
  return cleanObject(body)
}

function httpMethodOptions() {
  return {
    options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => ({ label: method, value: method })),
  }
}

function terminalStatus(status: unknown): boolean {
  const normalized = String(status ?? '').toLowerCase()
  return ['succeeded', 'success', 'failed', 'error', 'cancelled', 'canceled'].includes(normalized)
}

async function pollJob(context: AdobeContext, baseUrl: string, path: string, storeKey: string, dedupePrefix: string) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const response = objectValue(await adobeRequest(getAuth(context.auth), baseUrl, 'GET', path)) ?? {}
  const jobId = String(response.jobId ?? response.id ?? context.propsValue.jobId)
  const status = String(response.status ?? response.state ?? '')
  const previous = String(await context.store.get(storeKey) ?? '')
  await context.store.put(storeKey, status)

  if (terminalStatus(status) && previous !== status) {
    return [{ ...response, _dedupe_key: `${dedupePrefix}:${jobId}:${status}` }]
  }
  return []
}

const generateImageAction = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate Firefly images synchronously from a text prompt',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    numVariations: Property.Number({ displayName: 'Number of Variations', required: false }),
    promptBiasingLocaleCode: Property.ShortText({ displayName: 'Prompt Biasing Locale Code', required: false }),
    style: Property.Json({ displayName: 'Style', required: false }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    return adobeRequest(auth, fireflyBaseUrl(auth), 'POST', '/v3/images/generate', {
      body: imageGenerationBody(context.propsValue as Record<string, unknown>),
    })
  },
})

const generateImageAsyncAction = createAction({
  name: 'generate_image_async',
  displayName: 'Generate Image Async',
  description: 'Start an asynchronous Firefly text-to-image job',
  requireAuth: true,
  props: generateImageAction.props,
  async run(context) {
    const auth = getAuth(context.auth)
    return adobeRequest(auth, fireflyBaseUrl(auth), 'POST', '/v3/images/generate-async', {
      body: imageGenerationBody(context.propsValue as Record<string, unknown>),
    })
  },
})

const uploadImageAction = createAction({
  name: 'upload_image',
  displayName: 'Upload Image',
  description: 'Upload a source image for Firefly image-to-image operations. Uploaded assets are temporary.',
  requireAuth: true,
  props: {
    imageBase64: Property.LongText({ displayName: 'Image Base64', description: 'Raw base64 or a data URL.', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: true,
      defaultValue: 'image/png',
      options: {
        options: [
          { label: 'PNG', value: 'image/png' },
          { label: 'JPEG', value: 'image/jpeg' },
          { label: 'WEBP', value: 'image/webp' },
          { label: 'TIFF', value: 'image/tiff' },
          { label: 'JXL', value: 'image/jxl' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { imageBase64: string; contentType: string }
    const auth = getAuth(context.auth)
    return adobeRequest(auth, fireflyBaseUrl(auth), 'POST', '/v2/storage/image', {
      body: imageBytes(props.imageBase64),
      contentType: props.contentType,
    })
  },
})

const expandImageAsyncAction = createAction({
  name: 'expand_image_async',
  displayName: 'Expand Image Async',
  description: 'Start a Firefly generative image expansion job',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Request Body', description: 'Official Firefly expand request body.', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    return adobeRequest(auth, fireflyBaseUrl(auth), 'POST', '/v3/images/expand-async', {
      body: objectValue((context.propsValue as Record<string, unknown>).body) ?? {},
    })
  },
})

const fillImageAction = createAction({
  name: 'fill_image',
  displayName: 'Fill Image',
  description: 'Run Firefly generative fill on an image and mask request body',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Request Body', description: 'Official Firefly fill request body.', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    return adobeRequest(auth, fireflyBaseUrl(auth), 'POST', '/v3/images/fill', {
      body: objectValue((context.propsValue as Record<string, unknown>).body) ?? {},
    })
  },
})

const getFireflyJobStatusAction = createAction({
  name: 'get_firefly_job_status',
  displayName: 'Get Firefly Job Status',
  description: 'Get status for an asynchronous Firefly job',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string }
    const auth = getAuth(context.auth)
    return adobeRequest(auth, fireflyBaseUrl(auth), 'GET', `/v3/status/${encodeSegment(props.jobId)}`)
  },
})

const removeBackgroundAction = createAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Start a Photoshop API v2 remove-background job',
  requireAuth: true,
  props: {
    image: Property.Json({ displayName: 'Image', description: 'Official image object, for example { "source": { "url": "..." } }.', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'cutout',
      options: { options: [{ label: 'Cutout', value: 'cutout' }, { label: 'Mask', value: 'mask' }] },
    }),
    trim: Property.Checkbox({ displayName: 'Trim Transparent Edges', required: false }),
    backgroundColor: Property.Json({ displayName: 'Background Color', required: false }),
    colorDecontamination: Property.Number({ displayName: 'Color Decontamination', required: false }),
    output: Property.Json({ displayName: 'Output', description: 'Defaults to { "mediaType": "image/png" }.', required: false }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const auth = getAuth(context.auth)
    return adobeRequest(auth, photoshopBaseUrl(auth), 'POST', '/v2/remove-background', {
      body: cleanObject({
        ...objectValue(props.body),
        image: objectValue(props.image),
        mode: props.mode,
        trim: props.trim,
        backgroundColor: objectValue(props.backgroundColor),
        colorDecontamination: props.colorDecontamination,
        output: objectValue(props.output) ?? { mediaType: 'image/png' },
      }),
    })
  },
})

const getPhotoshopJobStatusAction = createAction({
  name: 'get_photoshop_job_status',
  displayName: 'Get Photoshop Job Status',
  description: 'Get status for a Photoshop API v2 job',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { jobId: string }
    const auth = getAuth(context.auth)
    return adobeRequest(auth, photoshopBaseUrl(auth), 'GET', `/v2/status/${encodeSegment(props.jobId)}`)
  },
})

function customApiCallAction(name: string, displayName: string, description: string, base: (auth: AdobeFireflyAuth) => string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: httpMethodOptions() }),
      path: Property.ShortText({ displayName: 'Path', required: true }),
      queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
      body: Property.Json({ displayName: 'Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as {
        method: string
        path: string
        queryParams?: Record<string, unknown>
        body?: Record<string, unknown>
      }
      const auth = getAuth(context.auth)
      return adobeRequest(auth, base(auth), props.method, props.path, {
        queryParams: objectValue(props.queryParams),
        body: objectValue(props.body),
      })
    },
  })
}

const customFireflyApiCallAction = customApiCallAction(
  'custom_firefly_api_call',
  'Custom Firefly API Call',
  'Call a Firefly API endpoint with Adobe authentication headers',
  fireflyBaseUrl,
)

const customPhotoshopApiCallAction = customApiCallAction(
  'custom_photoshop_api_call',
  'Custom Photoshop API Call',
  'Call a Photoshop API endpoint with Adobe authentication headers',
  photoshopBaseUrl,
)

const fireflyJobCompletedTrigger = createTrigger({
  name: 'firefly_job_completed',
  displayName: 'Firefly Job Completed',
  description: 'Poll a Firefly async job and emit when it reaches a terminal status',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: { jobId: 'job-abc123', status: 'succeeded' },
  async onEnable(context) {
    await context.store.put('fireflyJobStatus', '')
  },
  async onDisable(context) {
    await context.store.delete('fireflyJobStatus')
  },
  async run(context) {
    const ctx = context as unknown as AdobeContext
    const auth = getAuth(ctx.auth)
    return pollJob(ctx, fireflyBaseUrl(auth), `/v3/status/${encodeSegment(String(ctx.propsValue.jobId))}`, 'fireflyJobStatus', 'adobe-firefly-job')
  },
})

const photoshopJobCompletedTrigger = createTrigger({
  name: 'photoshop_job_completed',
  displayName: 'Photoshop Job Completed',
  description: 'Poll a Photoshop API job and emit when it reaches a terminal status',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: { jobId: 'job-abc123', status: 'succeeded' },
  async onEnable(context) {
    await context.store.put('photoshopJobStatus', '')
  },
  async onDisable(context) {
    await context.store.delete('photoshopJobStatus')
  },
  async run(context) {
    const ctx = context as unknown as AdobeContext
    const auth = getAuth(ctx.auth)
    return pollJob(ctx, photoshopBaseUrl(auth), `/v2/status/${encodeSegment(String(ctx.propsValue.jobId))}`, 'photoshopJobStatus', 'adobe-photoshop-job')
  },
})

export const adobeFireflyServices = createPiece({
  displayName: 'Adobe Firefly Services',
  description: 'Generate and edit creative assets with Adobe Firefly and Photoshop APIs',
  logoUrl: 'https://www.adobe.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: adobeFireflyServicesAuth,
  actions: [
    generateImageAction,
    generateImageAsyncAction,
    uploadImageAction,
    expandImageAsyncAction,
    fillImageAction,
    getFireflyJobStatusAction,
    removeBackgroundAction,
    getPhotoshopJobStatusAction,
    customFireflyApiCallAction,
    customPhotoshopApiCallAction,
  ],
  triggers: [
    fireflyJobCompletedTrigger,
    photoshopJobCompletedTrigger,
  ],
})
