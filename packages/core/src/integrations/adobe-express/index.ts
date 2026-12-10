import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const TOKEN_URL = 'https://ims-na1.adobelogin.com/ims/token/v3'
const BASE_URL = 'https://express-api.adobe.io'
const DEFAULT_SCOPES = 'openid,AdobeID,session,additional_info,read_organizations,ee.express_api'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function oauthClientId(auth: unknown): string {
  if (auth && typeof auth === 'object' && typeof (auth as { client_id?: unknown }).client_id === 'string') {
    const clientId = (auth as { client_id: string }).client_id.trim()
    if (clientId) return clientId
  }
  throw new Error('Adobe Express OAuth app client ID is required.')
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

async function adobeExpressRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject, queryParams?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${oauthAccessToken(auth, 'Adobe Express OAuth access token')}`,
    'X-API-KEY': oauthClientId(auth),
    Accept: 'application/json',
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(body)
  }
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Adobe Express API error (${response.status}): ${payload?.message ?? payload?.error ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

export const adobeExpressAuth = PieceAuth.OAuth2({
  displayName: 'Adobe Express OAuth2',
  description: 'Connect Adobe Express with an OAuth Server-to-Server app configured in Weavz.',
  required: true,
  authUrl: 'https://ims-na1.adobelogin.com/ims/authorize/v2',
  tokenUrl: TOKEN_URL,
  scope: [DEFAULT_SCOPES],
})
;(adobeExpressAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(adobeExpressAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

const listTaggedDocumentsAction = createAction({
  name: 'list_tagged_documents',
  displayName: 'List Tagged Documents',
  description: 'List Adobe Express documents tagged for API automation.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    sortBy: Property.ShortText({ displayName: 'Sort By', required: false, defaultValue: 'name' }),
  },
  async run(context) {
    const props = context.propsValue as { start?: number; limit?: number; sortBy?: string }
    return adobeExpressRequest(context.auth, '/beta/tagged-documents', 'GET', undefined, {
      start: props.start ?? 0,
      limit: props.limit ?? 10,
      sortBy: props.sortBy ?? 'name',
    })
  },
})

const getTaggedDocumentAction = createAction({
  name: 'get_tagged_document',
  displayName: 'Get Tagged Document',
  description: 'Get Adobe Express document metadata and tagged element details.',
  requireAuth: true,
  props: {
    documentId: Property.LongText({ displayName: 'Document URN', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { documentId: string }
    return adobeExpressRequest(context.auth, `/beta/tagged-documents/${encodeURIComponent(props.documentId)}`)
  },
})

const generateVariationAction = createAction({
  name: 'generate_variation',
  displayName: 'Generate Variation',
  description: 'Generate a new Adobe Express document variation by replacing tagged text, image, or video elements.',
  requireAuth: true,
  props: {
    documentId: Property.LongText({ displayName: 'Document URN', required: true }),
    pages: Property.ShortText({ displayName: 'Pages', description: 'Page range such as 1 or 1-3.', required: false }),
    preferredDocumentName: Property.ShortText({ displayName: 'Preferred Document Name', required: false }),
    tagMappings: Property.Json({ displayName: 'Tag Mappings', description: 'Object mapping tagged element names to text values or approved pre-signed image/video URLs.', required: true }),
    variationDetails: Property.Json({ displayName: 'Additional Variation Details', description: 'Optional fields merged into variationDetails.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { documentId: string; pages?: string; preferredDocumentName?: string; tagMappings: JsonObject; variationDetails?: JsonObject }
    return adobeExpressRequest(context.auth, '/beta/generate-variation', 'POST', {
      id: props.documentId,
      variationDetails: cleanObject({
        ...props.variationDetails,
        pages: props.pages,
        preferredDocumentName: props.preferredDocumentName,
        tagMappings: props.tagMappings,
      }),
    })
  },
})

const exportRenditionAction = createAction({
  name: 'export_rendition',
  displayName: 'Export Rendition',
  description: 'Export an Adobe Express tagged document as JPG, PNG, MP4, or PDF and return a status URL.',
  requireAuth: true,
  props: {
    documentId: Property.LongText({ displayName: 'Document URN', required: true }),
    pages: Property.ShortText({ displayName: 'Pages', description: 'Page range such as 1 or 1-3.', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: true,
      defaultValue: 'image/png',
      options: { options: [
        { label: 'PNG', value: 'image/png' },
        { label: 'JPG', value: 'image/jpeg' },
        { label: 'MP4', value: 'video/mp4' },
        { label: 'PDF', value: 'application/pdf' },
      ] },
    }),
    size: Property.Number({ displayName: 'Size', description: 'Longest side size for image/video renditions.', required: false }),
    options: Property.Json({ displayName: 'Additional Options', description: 'Optional Express export options merged with format and size.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { documentId: string; pages?: string; format: string; size?: number; options?: JsonObject }
    return adobeExpressRequest(context.auth, '/beta/export-rendition', 'POST', cleanObject({
      id: props.documentId,
      pages: props.pages,
      options: cleanObject({
        ...props.options,
        format: props.format,
        size: props.size,
      }),
    }))
  },
})

const getJobStatusAction = createAction({
  name: 'get_job_status',
  displayName: 'Get Job Status',
  description: 'Get Adobe Express variation or rendition export job status.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { jobId: string }
    return adobeExpressRequest(context.auth, `/status/${encodeURIComponent(props.jobId)}`)
  },
})

const jobCompletedTrigger = createTrigger({
  name: 'job_completed',
  displayName: 'Job Completed',
  description: 'Polls an Adobe Express job and emits once it reaches a terminal status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: {
    jobId: '6db69b7c-e3fc-46ef-bdde-b5314d04f1fd',
    status: 'succeeded',
    pageRenditionsResult: [{ renditionUrl: 'https://example.com/rendition.png', pageNumber: 1 }],
  },
  async onEnable(context) {
    await context.store.delete('emitted')
  },
  async onDisable(context) {
    await context.store.delete('emitted')
  },
  async run(context) {
    const emitted = await context.store.get('emitted')
    if (emitted) return []
    const props = context.propsValue as { jobId: string }
    const response = await adobeExpressRequest(context.auth, `/status/${encodeURIComponent(props.jobId)}`) as JsonObject
    const status = String(response.status ?? '').toLowerCase()
    if (['succeeded', 'success', 'failed', 'error', 'cancelled', 'canceled'].includes(status)) {
      await context.store.put('emitted', true)
      return [response]
    }
    return []
  },
})

export const adobeExpress = createPiece({
  displayName: 'Adobe Express',
  description: 'Automate tagged Adobe Express documents, generate variations, and export image, video, or PDF renditions',
  logoUrl: 'https://weavz.io/integrations/adobe-express.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: adobeExpressAuth,
  actions: [
    listTaggedDocumentsAction,
    getTaggedDocumentAction,
    generateVariationAction,
    exportRenditionAction,
    getJobStatusAction,
  ],
  triggers: [jobCompletedTrigger],
})
