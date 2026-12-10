import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type CanvaAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const BASE_URL = 'https://api.canva.com/rest/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const WEBHOOK_TYPES = [
  'comment',
  'design_access_requested',
  'design_approval_requested',
  'design_approval_response',
  'design_approval_reviewer_invalidated',
  'design_mention',
  'folder_access_requested',
  'share_design',
  'share_folder',
  'suggestion',
  'team_invite',
]

function canvaToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as CanvaAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Canva access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (objectValue(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const text = value.trim()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (!objectValue(parsed)) throw new Error()
    return parsed as JsonObject
  } catch {
    throw new Error(`${label} must be valid JSON object.`)
  }
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON array.`)
  const text = value.trim()
  if (!text) return undefined
  try {
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) throw new Error()
    return parsed
  } catch {
    throw new Error(`${label} must be valid JSON array.`)
  }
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

function valueToQueryParam(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.map(item => String(item)).filter(Boolean).join(',')
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQuery(url: URL, queryParams?: JsonObject): void {
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    const serialized = valueToQueryParam(value)
    if (serialized !== undefined) url.searchParams.set(key, serialized)
  }
}

function canvaUrl(path: string, queryParams?: JsonObject): URL {
  const normalized = path.startsWith('http') ? path : `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
  const url = new URL(normalized)
  if (url.hostname !== 'api.canva.com') throw new Error('Canva API calls must target api.canva.com.')
  appendQuery(url, queryParams)
  return url
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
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

async function canvaRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
  queryParams?: JsonObject,
  headers?: Record<string, string>,
): Promise<unknown> {
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const response = await fetch(canvaUrl(path, queryParams).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(hasBody ? { body: typeof body === 'string' || body instanceof Blob || body instanceof Uint8Array ? body as BodyInit : JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Canva API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

async function canvaPublicRequest(path: string): Promise<unknown> {
  const response = await fetch(canvaUrl(path).toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  const data = await readBody(response)
  if (!response.ok) throw new Error(`Canva API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function tokenFromContext(context: { auth: unknown }): string {
  return canvaToken(context.auth)
}

function base64EncodeText(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function createGetAction(name: string, displayName: string, description: string, props: any, path: (props: JsonObject) => string, queryKeys: string[] = []) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as unknown as JsonObject
      const query: JsonObject = {}
      for (const key of queryKeys) {
        if (hasValue(values[key])) query[key] = values[key]
      }
      return canvaRequest(tokenFromContext(context), path(values), 'GET', undefined, query)
    },
  })
}

function exportFormatFromProps(props: {
  format: string
  exportSettings?: unknown
  exportQuality?: string
  pageSize?: string
  pages?: unknown
  width?: number
  height?: number
  jpgQuality?: number
  mp4Quality?: string
  lossless?: boolean
  transparentBackground?: boolean
  asSingleImage?: boolean
}): JsonObject {
  if (hasValue(props.exportSettings)) return jsonObject(props.exportSettings, 'Export Settings')
  const format: JsonObject = cleanBody({
    type: props.format,
    export_quality: props.exportQuality,
    size: props.pageSize,
    width: props.width,
    height: props.height,
  })
  const pages = jsonArray(props.pages, 'Pages')
  if (pages) format.pages = pages
  if (props.format === 'jpg' && hasValue(props.jpgQuality)) format.quality = props.jpgQuality
  if (props.format === 'mp4' && hasValue(props.mp4Quality)) format.quality = props.mp4Quality
  if (props.format === 'png') {
    if (props.lossless !== undefined) format.lossless = props.lossless
    if (props.transparentBackground !== undefined) format.transparent_background = props.transparentBackground
    if (props.asSingleImage !== undefined) format.as_single_image = props.asSingleImage
  }
  return format
}

const getUserAction = createGetAction(
  'get_user',
  'Get User',
  'Get the authenticated Canva user.',
  {},
  () => '/users/me',
)

const getUserCapabilitiesAction = createGetAction(
  'get_user_capabilities',
  'Get User Capabilities',
  'Get Canva API capabilities for the authenticated user account.',
  {},
  () => '/users/me/capabilities',
)

const getUserProfileAction = createGetAction(
  'get_user_profile',
  'Get User Profile',
  'Get the current Canva user profile, including display name where available.',
  {},
  () => '/users/me/profile',
)

const createDesignAction = createAction({
  name: 'create_design',
  displayName: 'Create Design',
  description: 'Create a new Canva design.',
  requireAuth: true,
  props: {
    design_type: Property.StaticDropdown({
      displayName: 'Design Type',
      required: false,
      options: {
        options: [
          { label: 'Presentation', value: 'presentation' },
          { label: 'Poster', value: 'poster' },
          { label: 'Social Media', value: 'social_media' },
          { label: 'Document', value: 'document' },
          { label: 'Whiteboard', value: 'whiteboard' },
          { label: 'Video', value: 'video' },
        ],
      },
    }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    asset_id: Property.ShortText({ displayName: 'Asset ID', description: 'Optional asset to use when creating a design.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return canvaRequest(tokenFromContext(context), '/designs', 'POST', cleanBody({
      design_type: props.design_type,
      title: props.title,
      asset_id: props.asset_id,
    }))
  },
})

const listDesignsAction = createGetAction(
  'list_designs',
  'List Designs',
  'List designs in the authenticated user account.',
  {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
    ownership: Property.StaticDropdown({
      displayName: 'Ownership',
      required: false,
      options: { options: ['any', 'owned', 'shared'].map(value => ({ label: value, value })) },
    }),
    sort_by: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: ['created_ascending', 'created_descending', 'modified_ascending', 'modified_descending', 'title_ascending', 'title_descending'].map(value => ({ label: value, value })) },
    }),
  },
  () => '/designs',
  ['limit', 'continuation', 'ownership', 'sort_by'],
)

const getDesignAction = createGetAction(
  'get_design',
  'Get Design',
  'Get metadata for a Canva design.',
  { designId: Property.ShortText({ displayName: 'Design ID', required: true }) },
  props => `/designs/${encodeSegment(String(props.designId))}`,
)

const getDesignPagesAction = createGetAction(
  'get_design_pages',
  'Get Design Pages',
  'Get metadata for pages in a Canva design.',
  { designId: Property.ShortText({ displayName: 'Design ID', required: true }) },
  props => `/designs/${encodeSegment(String(props.designId))}/pages`,
)

const getDesignDatasetAction = createGetAction(
  'get_design_dataset',
  'Get Design Dataset',
  'Get autofillable fields for a Canva design.',
  { designId: Property.ShortText({ displayName: 'Design ID', required: true }) },
  props => `/designs/${encodeSegment(String(props.designId))}/dataset`,
)

const getDesignExportFormatsAction = createGetAction(
  'get_design_export_formats',
  'Get Design Export Formats',
  'Get export formats available for a Canva design.',
  { designId: Property.ShortText({ displayName: 'Design ID', required: true }) },
  props => `/designs/${encodeSegment(String(props.designId))}/export-formats`,
)

const getDesignAnalyticsAction = createGetAction(
  'get_design_analytics',
  'Get Design Analytics',
  'Get aggregated Canva design analytics such as total views, unique viewers, and view duration metrics.',
  { designId: Property.ShortText({ displayName: 'Design ID', required: true }) },
  props => `/designs/${encodeSegment(String(props.designId))}/analytics`,
)

const getDesignAnalyticsViewersAction = createGetAction(
  'get_design_analytics_viewers',
  'Get Design Analytics Viewers',
  'Get information about users who have viewed a Canva design.',
  {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    link_id: Property.ShortText({ displayName: 'Trackable Link ID', description: 'Optional trackable link ID to filter viewer traffic.', required: false }),
    first_viewed_after: Property.Number({ displayName: 'First Viewed After', description: 'Unix timestamp in seconds.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
  },
  props => `/designs/${encodeSegment(String(props.designId))}/analytics/viewers`,
  ['link_id', 'first_viewed_after', 'limit', 'continuation'],
)

const getDesignAnalyticsViewsOverTimeAction = createGetAction(
  'get_design_analytics_views_over_time',
  'Get Design Analytics Views Over Time',
  'Get Canva design view counts over a time period.',
  {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    start_time: Property.Number({ displayName: 'Start Time', description: 'Inclusive Unix timestamp in seconds.', required: false }),
    end_time: Property.Number({ displayName: 'End Time', description: 'Inclusive Unix timestamp in seconds.', required: false }),
    timezone: Property.ShortText({ displayName: 'Timezone', description: 'UTC offset used for bucketing, for example +00:00 or +10:00.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of time buckets per page.', required: false }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
  },
  props => `/designs/${encodeSegment(String(props.designId))}/analytics/views-over-time`,
  ['start_time', 'end_time', 'timezone', 'limit', 'continuation'],
)

const getDesignAnalyticsPageViewsAction = createAction({
  name: 'get_design_analytics_page_views',
  displayName: 'Get Design Analytics Page Views',
  description: 'Get Canva analytics for individual pages in a design.',
  requireAuth: true,
  props: {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    body: Property.Json({ displayName: 'Page Views Request Body', description: 'Official page-views request body, for example page indexes or filters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { designId: string; body?: unknown }
    return canvaRequest(tokenFromContext(context), `/designs/${encodeSegment(props.designId)}/analytics/page-views`, 'POST', jsonObject(props.body, 'Page Views Request Body'))
  },
})

const getDesignAnalyticsLinksAction = createGetAction(
  'get_design_analytics_links',
  'Get Design Analytics Links',
  'Get analytics for links in a Canva design.',
  {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
  },
  props => `/designs/${encodeSegment(String(props.designId))}/analytics/links`,
  ['limit', 'continuation'],
)

const createExportJobAction = createAction({
  name: 'create_export_job',
  displayName: 'Create Export Job',
  description: 'Start an asynchronous Canva design export job.',
  requireAuth: true,
  props: {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Export Format',
      required: true,
      defaultValue: 'pdf',
      options: { options: ['pdf', 'jpg', 'png', 'gif', 'pptx', 'mp4', 'csv', 'html_bundle', 'html_standalone'].map(value => ({ label: value, value })) },
    }),
    exportQuality: Property.StaticDropdown({
      displayName: 'Export Quality',
      description: 'Official Canva export_quality field for supported formats.',
      required: false,
      options: { options: ['regular', 'pro'].map(value => ({ label: value, value })) },
    }),
    pages: Property.Json({ displayName: 'Pages', description: 'Optional JSON array of 1-based page numbers, for example [1,2,3].', required: false }),
    pageSize: Property.StaticDropdown({
      displayName: 'PDF Page Size',
      description: 'Official size field for PDF exports from Canva Docs.',
      required: false,
      options: { options: ['a4', 'a3', 'letter', 'legal'].map(value => ({ label: value, value })) },
    }),
    width: Property.Number({ displayName: 'Width', description: 'Optional exported image/video width in pixels.', required: false }),
    height: Property.Number({ displayName: 'Height', description: 'Optional exported image/video height in pixels.', required: false }),
    jpgQuality: Property.Number({ displayName: 'JPEG Quality', description: 'Official JPEG quality value from 1 to 100.', required: false }),
    mp4Quality: Property.StaticDropdown({
      displayName: 'MP4 Quality',
      required: false,
      options: { options: ['horizontal_480p', 'horizontal_720p', 'horizontal_1080p', 'horizontal_4k', 'vertical_480p', 'vertical_720p', 'vertical_1080p', 'vertical_4k'].map(value => ({ label: value, value })) },
    }),
    lossless: Property.Checkbox({ displayName: 'PNG Lossless', required: false }),
    transparentBackground: Property.Checkbox({ displayName: 'PNG Transparent Background', required: false }),
    asSingleImage: Property.Checkbox({ displayName: 'PNG As Single Image', required: false }),
    exportSettings: Property.Json({ displayName: 'Export Settings Override', description: 'Optional complete official format payload. When provided, this replaces the fields above.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      designId: string
      format: string
      exportSettings?: unknown
      exportQuality?: string
      pageSize?: string
      pages?: unknown
      width?: number
      height?: number
      jpgQuality?: number
      mp4Quality?: string
      lossless?: boolean
      transparentBackground?: boolean
      asSingleImage?: boolean
    }
    return canvaRequest(tokenFromContext(context), '/exports', 'POST', {
      design_id: props.designId,
      format: exportFormatFromProps(props),
    })
  },
})

const getExportJobAction = createGetAction(
  'get_export_job',
  'Get Export Job',
  'Get the status and result URLs for a Canva export job.',
  { exportId: Property.ShortText({ displayName: 'Export ID', required: true }) },
  props => `/exports/${encodeSegment(String(props.exportId))}`,
)

const listBrandTemplatesAction = createGetAction(
  'list_brand_templates',
  'List Brand Templates',
  'List Canva brand templates available to the authenticated user.',
  {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
    ownership: Property.StaticDropdown({
      displayName: 'Ownership',
      required: false,
      options: { options: ['any', 'owned', 'shared'].map(value => ({ label: value, value })) },
    }),
    sort_by: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: ['relevance', 'modified_descending', 'modified_ascending', 'title_descending', 'title_ascending'].map(value => ({ label: value, value })) },
    }),
    dataset: Property.StaticDropdown({
      displayName: 'Dataset Filter',
      description: 'Filter templates by whether they contain autofill dataset definitions.',
      required: false,
      options: { options: ['any', 'non_empty'].map(value => ({ label: value, value })) },
    }),
  },
  () => '/brand-templates',
  ['query', 'limit', 'continuation', 'ownership', 'sort_by', 'dataset'],
)

const getBrandTemplateAction = createGetAction(
  'get_brand_template',
  'Get Brand Template',
  'Get metadata for a Canva brand template.',
  { brandTemplateId: Property.ShortText({ displayName: 'Brand Template ID', required: true }) },
  props => `/brand-templates/${encodeSegment(String(props.brandTemplateId))}`,
)

const getBrandTemplateDatasetAction = createGetAction(
  'get_brand_template_dataset',
  'Get Brand Template Dataset',
  'Get autofillable fields for a Canva brand template.',
  { brandTemplateId: Property.ShortText({ displayName: 'Brand Template ID', required: true }) },
  props => `/brand-templates/${encodeSegment(String(props.brandTemplateId))}/dataset`,
)

const publishBrandTemplateAction = createAction({
  name: 'publish_brand_template',
  displayName: 'Publish Brand Template',
  description: 'Publish a Canva design as a brand template, or republish a draft of an existing brand template.',
  requireAuth: true,
  props: {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { designId: string }
    return canvaRequest(tokenFromContext(context), '/brand-templates', 'POST', { design_id: props.designId })
  },
})

const createAutofillJobAction = createAction({
  name: 'create_design_autofill_job',
  displayName: 'Create Design Autofill Job',
  description: 'Start an asynchronous Canva design autofill job from a brand template or existing design.',
  requireAuth: true,
  props: {
    autofillType: Property.StaticDropdown({
      displayName: 'Autofill Type',
      required: true,
      defaultValue: 'create_from_brand_template',
      options: {
        options: [
          { label: 'Create From Brand Template', value: 'create_from_brand_template' },
          { label: 'Create From Design', value: 'create_from_design' },
        ],
      },
    }),
    brandTemplateId: Property.ShortText({ displayName: 'Brand Template ID', description: 'Required for create_from_brand_template.', required: false }),
    designId: Property.ShortText({ displayName: 'Design ID', description: 'Required for create_from_design.', required: false }),
    data: Property.Json({ displayName: 'Autofill Data', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { autofillType?: string; brandTemplateId?: string; designId?: string; data: unknown; title?: string }
    const type = props.autofillType ?? 'create_from_brand_template'
    const body: JsonObject = cleanBody({ type, title: props.title, data: jsonObject(props.data, 'Autofill Data') })
    if (type === 'create_from_design') {
      if (!props.designId) throw new Error('Design ID is required for create_from_design autofill jobs.')
      body.design_id = props.designId
    } else {
      if (!props.brandTemplateId) throw new Error('Brand Template ID is required for create_from_brand_template autofill jobs.')
      body.brand_template_id = props.brandTemplateId
    }
    return canvaRequest(tokenFromContext(context), '/autofills', 'POST', body)
  },
})

const getAutofillJobAction = createGetAction(
  'get_design_autofill_job',
  'Get Design Autofill Job',
  'Get the status and result design for a Canva autofill job.',
  { autofillId: Property.ShortText({ displayName: 'Autofill Job ID', required: true }) },
  props => `/autofills/${encodeSegment(String(props.autofillId))}`,
)

const createDesignImportJobAction = createAction({
  name: 'create_design_import_job',
  displayName: 'Create Design Import Job',
  description: 'Import an external design file into Canva using an octet-stream upload.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    title: Property.ShortText({ displayName: 'Design Title', required: true }),
    mimeType: Property.ShortText({ displayName: 'MIME Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { file: unknown; title: string; mimeType?: string }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.title })
    return canvaRequest(
      tokenFromContext(context),
      '/imports',
      'POST',
      resolved.bytes,
      undefined,
      {
        'Content-Type': 'application/octet-stream',
        'Import-Metadata': JSON.stringify(cleanBody({ title_base64: base64EncodeText(props.title), mime_type: props.mimeType || resolved.mimeType })),
      },
    )
  },
})

const getDesignImportJobAction = createGetAction(
  'get_design_import_job',
  'Get Design Import Job',
  'Get the status and result of a Canva design import job.',
  { jobId: Property.ShortText({ displayName: 'Import Job ID', required: true }) },
  props => `/imports/${encodeSegment(String(props.jobId))}`,
)

const createUrlDesignImportJobAction = createAction({
  name: 'create_url_design_import_job',
  displayName: 'Create URL Design Import Job',
  description: 'Import an external design file into Canva from a public URL.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Design Title', required: true }),
    url: Property.ShortText({ displayName: 'File URL', required: true }),
    mimeType: Property.ShortText({ displayName: 'MIME Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { title: string; url: string; mimeType?: string }
    return canvaRequest(tokenFromContext(context), '/url-imports', 'POST', cleanBody({ title: props.title, url: props.url, mime_type: props.mimeType }))
  },
})

const getUrlDesignImportJobAction = createGetAction(
  'get_url_design_import_job',
  'Get URL Design Import Job',
  'Get the status and result of a Canva URL design import job.',
  { jobId: Property.ShortText({ displayName: 'URL Import Job ID', required: true }) },
  props => `/url-imports/${encodeSegment(String(props.jobId))}`,
)

const createDesignMergeJobAction = createAction({
  name: 'create_design_merge_job',
  displayName: 'Create Design Merge Job',
  description: 'Start a Canva design merge job from an official merge request body.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Merge Request Body', description: 'Official /merges request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { body: unknown }
    return canvaRequest(tokenFromContext(context), '/merges', 'POST', jsonObject(props.body, 'Merge Request Body'))
  },
})

const getDesignMergeJobAction = createGetAction(
  'get_design_merge_job',
  'Get Design Merge Job',
  'Get the status and result of a Canva design merge job.',
  { jobId: Property.ShortText({ displayName: 'Merge Job ID', required: true }) },
  props => `/merges/${encodeSegment(String(props.jobId))}`,
)

const createDesignResizeJobAction = createAction({
  name: 'create_design_resize_job',
  displayName: 'Create Design Resize Job',
  description: 'Start a Canva design resize job using a preset or custom design type.',
  requireAuth: true,
  props: {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    designType: Property.Json({ displayName: 'Design Type', description: 'Official design_type object, for example {"type":"preset","name":"presentation"} or {"type":"custom","width":1080,"height":1080}.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { designId: string; designType: unknown }
    return canvaRequest(tokenFromContext(context), '/resizes', 'POST', { design_id: props.designId, design_type: jsonObject(props.designType, 'Design Type') })
  },
})

const getDesignResizeJobAction = createGetAction(
  'get_design_resize_job',
  'Get Design Resize Job',
  'Get the status and result of a Canva design resize job.',
  { jobId: Property.ShortText({ displayName: 'Resize Job ID', required: true }) },
  props => `/resizes/${encodeSegment(String(props.jobId))}`,
)

const getWebhookPublicKeysAction = createAction({
  name: 'get_webhook_public_keys',
  displayName: 'Get Webhook Public Keys',
  description: 'Get Canva Connect public JWKs for verifying outgoing webhook signatures.',
  requireAuth: false,
  props: {},
  async run() {
    return canvaPublicRequest('/connect/keys')
  },
})

const createAssetUploadJobAction = createAction({
  name: 'create_asset_upload_job',
  displayName: 'Create Asset Upload Job',
  description: 'Upload an image or video asset to Canva with an octet-stream body.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    name: Property.ShortText({ displayName: 'Asset Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { file: unknown; name: string }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.name })
    return canvaRequest(
      tokenFromContext(context),
      '/asset-uploads',
      'POST',
      resolved.bytes,
      undefined,
      {
        'Content-Type': 'application/octet-stream',
        'Asset-Upload-Metadata': JSON.stringify({ name_base64: base64EncodeText(props.name || resolved.filename || 'upload') }),
      },
    )
  },
})

const getAssetUploadJobAction = createGetAction(
  'get_asset_upload_job',
  'Get Asset Upload Job',
  'Get the status and result of a Canva asset upload job.',
  { jobId: Property.ShortText({ displayName: 'Asset Upload Job ID', required: true }) },
  props => `/asset-uploads/${encodeSegment(String(props.jobId))}`,
)

const createAssetUploadJobFromUrlAction = createAction({
  name: 'create_asset_upload_job_from_url',
  displayName: 'Create Asset Upload Job From URL',
  description: 'Start an asynchronous asset upload job from a URL.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Asset URL', required: true }),
    name: Property.ShortText({ displayName: 'Asset Name', required: true }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; name: string; tags?: unknown[] }
    return canvaRequest(tokenFromContext(context), '/url-asset-uploads', 'POST', cleanBody({
      url: props.url,
      name: props.name,
      tags: props.tags,
    }))
  },
})

const getAssetUploadJobFromUrlAction = createGetAction(
  'get_asset_upload_job_from_url',
  'Get Asset Upload Job From URL',
  'Get the status and result of a Canva URL asset upload job.',
  { jobId: Property.ShortText({ displayName: 'URL Asset Upload Job ID', required: true }) },
  props => `/url-asset-uploads/${encodeSegment(String(props.jobId))}`,
)

const getAssetAction = createGetAction(
  'get_asset',
  'Get Asset',
  'Get metadata for a Canva asset.',
  { assetId: Property.ShortText({ displayName: 'Asset ID', required: true }) },
  props => `/assets/${encodeSegment(String(props.assetId))}`,
)

const updateAssetAction = createAction({
  name: 'update_asset',
  displayName: 'Update Asset',
  description: 'Update Canva asset metadata.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { assetId: string; name?: string; tags?: unknown[] }
    return canvaRequest(tokenFromContext(context), `/assets/${encodeSegment(props.assetId)}`, 'PATCH', cleanBody({ name: props.name, tags: props.tags }))
  },
})

const deleteAssetAction = createAction({
  name: 'delete_asset',
  displayName: 'Delete Asset',
  description: 'Delete a Canva asset.',
  requireAuth: true,
  props: { assetId: Property.ShortText({ displayName: 'Asset ID', required: true }) },
  async run(context) {
    const props = context.propsValue as unknown as { assetId: string }
    return canvaRequest(tokenFromContext(context), `/assets/${encodeSegment(props.assetId)}`, 'DELETE')
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a Canva folder.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Folder Name', required: true }),
    parentFolderId: Property.ShortText({ displayName: 'Parent Folder ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; parentFolderId?: string }
    return canvaRequest(tokenFromContext(context), '/folders', 'POST', cleanBody({ name: props.name, parent_folder_id: props.parentFolderId }))
  },
})

const getFolderAction = createGetAction(
  'get_folder',
  'Get Folder',
  'Get Canva folder metadata.',
  { folderId: Property.ShortText({ displayName: 'Folder ID', required: true }) },
  props => `/folders/${encodeSegment(String(props.folderId))}`,
)

const updateFolderAction = createAction({
  name: 'update_folder',
  displayName: 'Update Folder',
  description: 'Update Canva folder metadata.',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true }),
    name: Property.ShortText({ displayName: 'Folder Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { folderId: string; name: string }
    return canvaRequest(tokenFromContext(context), `/folders/${encodeSegment(props.folderId)}`, 'PATCH', { name: props.name })
  },
})

const deleteFolderAction = createAction({
  name: 'delete_folder',
  displayName: 'Delete Folder',
  description: 'Delete a Canva folder.',
  requireAuth: true,
  props: { folderId: Property.ShortText({ displayName: 'Folder ID', required: true }) },
  async run(context) {
    const props = context.propsValue as unknown as { folderId: string }
    return canvaRequest(tokenFromContext(context), `/folders/${encodeSegment(props.folderId)}`, 'DELETE')
  },
})

const listFolderItemsAction = createGetAction(
  'list_folder_items',
  'List Folder Items',
  'List designs, folders, image assets, and brand templates in a Canva folder.',
  {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true, defaultValue: 'root' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
    item_types: Property.StaticMultiSelectDropdown({
      displayName: 'Item Types',
      required: false,
      options: { options: ['design', 'folder', 'image', 'brand_template'].map(value => ({ label: value, value })) },
    }),
    sort_by: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: ['created_ascending', 'created_descending', 'modified_ascending', 'modified_descending', 'title_ascending', 'title_descending'].map(value => ({ label: value, value })) },
    }),
    pin_status: Property.StaticDropdown({
      displayName: 'Pin Status',
      required: false,
      options: { options: ['any', 'pinned'].map(value => ({ label: value, value })) },
    }),
  },
  props => `/folders/${encodeSegment(String(props.folderId))}/items`,
  ['limit', 'continuation', 'item_types', 'sort_by', 'pin_status'],
)

const moveFolderItemAction = createAction({
  name: 'move_folder_item',
  displayName: 'Move Folder Item',
  description: 'Move a Canva folder item to another folder.',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    toFolderId: Property.ShortText({ displayName: 'To Folder ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { itemId: string; toFolderId: string }
    return canvaRequest(tokenFromContext(context), '/folders/move', 'POST', {
      item_id: props.itemId,
      to_folder_id: props.toFolderId,
    })
  },
})

const createCommentThreadAction = createAction({
  name: 'create_comment_thread',
  displayName: 'Create Comment Thread',
  description: 'Create a top-level Canva design comment thread.',
  requireAuth: true,
  props: {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    messagePlaintext: Property.LongText({ displayName: 'Message Plaintext', required: true }),
    assigneeId: Property.ShortText({ displayName: 'Assignee User ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { designId: string; messagePlaintext: string; assigneeId?: string }
    return canvaRequest(tokenFromContext(context), `/designs/${encodeSegment(props.designId)}/comments`, 'POST', cleanBody({
      message_plaintext: props.messagePlaintext,
      assignee_id: props.assigneeId,
    }))
  },
})

const createCommentReplyAction = createAction({
  name: 'create_comment_reply',
  displayName: 'Create Comment Reply',
  description: 'Reply to a Canva design comment thread.',
  requireAuth: true,
  props: {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    messagePlaintext: Property.LongText({ displayName: 'Message Plaintext', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { designId: string; threadId: string; messagePlaintext: string }
    return canvaRequest(tokenFromContext(context), `/designs/${encodeSegment(props.designId)}/comments/${encodeSegment(props.threadId)}/replies`, 'POST', {
      message_plaintext: props.messagePlaintext,
    })
  },
})

const getCommentThreadAction = createGetAction(
  'get_comment_thread',
  'Get Comment Thread',
  'Get a Canva design comment thread.',
  {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
  },
  props => `/designs/${encodeSegment(String(props.designId))}/comments/${encodeSegment(String(props.threadId))}`,
)

const listCommentRepliesAction = createGetAction(
  'list_comment_replies',
  'List Comment Replies',
  'List replies for a Canva design comment thread.',
  {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    continuation: Property.ShortText({ displayName: 'Continuation Token', required: false }),
  },
  props => `/designs/${encodeSegment(String(props.designId))}/comments/${encodeSegment(String(props.threadId))}/replies`,
  ['limit', 'continuation'],
)

const getCommentReplyAction = createGetAction(
  'get_comment_reply',
  'Get Comment Reply',
  'Get one Canva design comment reply.',
  {
    designId: Property.ShortText({ displayName: 'Design ID', required: true }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    replyId: Property.ShortText({ displayName: 'Reply ID', required: true }),
  },
  props => `/designs/${encodeSegment(String(props.designId))}/comments/${encodeSegment(String(props.threadId))}/replies/${encodeSegment(String(props.replyId))}`,
)

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Canva Connect API call.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under /rest/v1, for example /designs.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; body?: unknown; queryParams?: JsonObject; failsafe?: boolean }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported Canva HTTP method: ${method}`)
    if (!props.path.startsWith('/')) throw new Error('Canva custom API path must start with /.')
    try {
      return await canvaRequest(tokenFromContext(context), props.path, method, props.body, props.queryParams)
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function querySecret(query: unknown): string | undefined {
  const value = objectValue(query)?.secret
  return hasValue(value) ? String(value) : undefined
}

function sharedSecretMatches(context: any, sharedSecret?: string): boolean | undefined {
  if (!sharedSecret) return undefined
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const query = context.payload?.query ?? context.payload?.queryParams
  return [
    headerValue(headers, 'x-weavz-secret'),
    querySecret(query),
    body.secret,
  ].some(value => value === sharedSecret)
}

function webhookDedupeKey(body: JsonObject): string {
  const payload = objectValue(body.payload) ?? body
  return `canva:${body.type ?? 'notification'}:${payload.id ?? payload.design_id ?? payload.folder_id ?? payload.comment_id ?? JSON.stringify(payload).slice(0, 100)}:${body.created_at ?? payload.created_at ?? payload.updated_at ?? ''}`
}

function filterWebhook(body: JsonObject, props: { types?: string[]; sharedSecret?: string; requireSharedSecret?: boolean }, context: any) {
  if (props.types?.length && !props.types.includes(String(body.type))) return undefined
  const verified = sharedSecretMatches(context, props.sharedSecret)
  if (props.requireSharedSecret && verified !== true) return undefined
  return {
    ...body,
    _dedupe_key: webhookDedupeKey(body),
    ...(verified !== undefined ? { _shared_secret_verified: verified } : {}),
  }
}

const webhookInstructions = `## Setup Instructions

Configure Canva outgoing webhook notifications for this integration and use:

\`{{webhookUrl}}\`

Canva Connect webhook notifications are preview and outgoing-only. If you need shared-secret checking, configure your webhook URL or relay to send \`x-weavz-secret\`, a \`secret\` query parameter, or a \`secret\` field in the JSON body.`

const webhookReceivedTrigger = createTrigger({
  name: 'webhook_received',
  displayName: 'Webhook Received',
  description: 'Receive Canva outgoing webhook notification payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
    types: Property.StaticMultiSelectDropdown({
      displayName: 'Notification Types',
      required: false,
      options: { options: WEBHOOK_TYPES.map(value => ({ label: value, value })) },
    }),
    sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
    requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
  },
  sampleData: { type: 'comment', created_at: 1764560000, payload: { design_id: 'DAG123', comment_id: 'comment-1' } },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const event = filterWebhook(webhookBody(context), context.propsValue as any, context)
    return event ? [event] : []
  },
})

function typedWebhookTrigger(name: string, displayName: string, types: string[], sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Receive Canva ${types.join(', ')} webhook notifications.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      instructions: Property.MarkDown({ value: webhookInstructions }),
      sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
      requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
    },
    sampleData,
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const event = filterWebhook(webhookBody(context), { ...(context.propsValue as any), types }, context)
      return event ? [event] : []
    },
  })
}

function folderItemMarker(item: JsonObject): string {
  const folder = objectValue(item.folder)
  const design = objectValue(item.design)
  const image = objectValue(item.image)
  const value = folder ?? design ?? image ?? item
  return String(value.updated_at ?? value.created_at ?? value.title ?? value.name ?? JSON.stringify(value))
}

async function pollItems(store: PollingStore, items: JsonObject[]): Promise<JsonObject[]> {
  const previous = objectValue(await store.get('folderItems')) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const value = objectValue(item.folder) ?? objectValue(item.design) ?? objectValue(item.image) ?? item
    const id = String(value.id ?? JSON.stringify(value).slice(0, 100))
    const marker = folderItemMarker(item)
    next[id] = marker
    if (previous[id] !== undefined && previous[id] !== marker) changed.push({ ...item, _dedupe_key: `canva:folder-item:${id}:${marker}` })
  }
  await store.put('folderItems', next)
  return changed
}

const folderItemsChangedTrigger = createTrigger({
  name: 'folder_items_changed',
  displayName: 'Folder Items Changed',
  description: 'Poll Canva folder items and emit changed items after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: true, defaultValue: 'root' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { type: 'design', design: { id: 'DAG123', title: 'Campaign', updated_at: 1764560000 } },
  async onEnable(context) {
    await context.store.delete('folderItems')
  },
  async onDisable(context) {
    await context.store.delete('folderItems')
  },
  async run(context) {
    const props = context.propsValue as { folderId: string; limit?: number }
    const response = await canvaRequest(tokenFromContext(context), `/folders/${encodeSegment(props.folderId)}/items`, 'GET', undefined, { limit: props.limit ?? 50 })
    const items = objectValue(response)?.items
    return pollItems(context.store, Array.isArray(items) ? items.filter((item): item is JsonObject => Boolean(objectValue(item))) : [])
  },
})

async function pollJobStatus(store: PollingStore, key: string, status: string, payload: JsonObject): Promise<JsonObject[]> {
  const previous = await store.get(key)
  await store.put(key, status)
  if (previous === undefined || previous === status || !['success', 'failed'].includes(status)) return []
  return [{ ...payload, _dedupe_key: `canva:${key}:${status}` }]
}

const exportJobCompletedTrigger = createTrigger({
  name: 'export_job_completed',
  displayName: 'Export Job Completed',
  description: 'Poll a Canva export job and emit when it reaches success or failed after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { exportId: Property.ShortText({ displayName: 'Export ID', required: true }) },
  sampleData: { job: { id: 'export-1', status: 'success', urls: ['https://export.canva.com/file'] } },
  async onEnable(context) {
    await context.store.delete('exportJobStatus')
  },
  async onDisable(context) {
    await context.store.delete('exportJobStatus')
  },
  async run(context) {
    const props = context.propsValue as { exportId: string }
    const response = await canvaRequest(tokenFromContext(context), `/exports/${encodeSegment(props.exportId)}`)
    const status = String(objectValue(objectValue(response)?.job)?.status ?? objectValue(response)?.status ?? '')
    return pollJobStatus(context.store, 'exportJobStatus', status, objectValue(response) ?? { response })
  },
})

const autofillJobCompletedTrigger = createTrigger({
  name: 'autofill_job_completed',
  displayName: 'Autofill Job Completed',
  description: 'Poll a Canva autofill job and emit when it reaches success or failed after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { autofillId: Property.ShortText({ displayName: 'Autofill Job ID', required: true }) },
  sampleData: { job: { id: 'autofill-1', status: 'success', design: { id: 'DAG123' } } },
  async onEnable(context) {
    await context.store.delete('autofillJobStatus')
  },
  async onDisable(context) {
    await context.store.delete('autofillJobStatus')
  },
  async run(context) {
    const props = context.propsValue as { autofillId: string }
    const response = await canvaRequest(tokenFromContext(context), `/autofills/${encodeSegment(props.autofillId)}`)
    const status = String(objectValue(objectValue(response)?.job)?.status ?? objectValue(response)?.status ?? '')
    return pollJobStatus(context.store, 'autofillJobStatus', status, objectValue(response) ?? { response })
  },
})

function canvaJobCompletedTrigger(name: string, displayName: string, description: string, jobIdProp: string, path: (jobId: string) => string, storeKey: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { [jobIdProp]: Property.ShortText({ displayName: 'Job ID', required: true }) },
    sampleData,
    async onEnable(context) {
      await context.store.delete(storeKey)
    },
    async onDisable(context) {
      await context.store.delete(storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const jobId = String(props[jobIdProp] ?? '')
      const response = await canvaRequest(tokenFromContext(context), path(jobId))
      const status = String(objectValue(objectValue(response)?.job)?.status ?? objectValue(response)?.status ?? '')
      return pollJobStatus(context.store, storeKey, status, objectValue(response) ?? { response })
    },
  })
}

const designImportJobCompletedTrigger = canvaJobCompletedTrigger(
  'design_import_job_completed',
  'Design Import Job Completed',
  'Poll a Canva design import job and emit when it reaches success or failed after the initial baseline.',
  'jobId',
  jobId => `/imports/${encodeSegment(jobId)}`,
  'designImportJobStatus',
  { job: { id: 'import-1', status: 'success', design: { id: 'DAG123' } } },
)

const urlDesignImportJobCompletedTrigger = canvaJobCompletedTrigger(
  'url_design_import_job_completed',
  'URL Design Import Job Completed',
  'Poll a Canva URL design import job and emit when it reaches success or failed after the initial baseline.',
  'jobId',
  jobId => `/url-imports/${encodeSegment(jobId)}`,
  'urlDesignImportJobStatus',
  { job: { id: 'url-import-1', status: 'success', design: { id: 'DAG123' } } },
)

const designMergeJobCompletedTrigger = canvaJobCompletedTrigger(
  'design_merge_job_completed',
  'Design Merge Job Completed',
  'Poll a Canva design merge job and emit when it reaches success or failed after the initial baseline.',
  'jobId',
  jobId => `/merges/${encodeSegment(jobId)}`,
  'designMergeJobStatus',
  { job: { id: 'merge-1', status: 'success', design: { id: 'DAG123' } } },
)

const designResizeJobCompletedTrigger = canvaJobCompletedTrigger(
  'design_resize_job_completed',
  'Design Resize Job Completed',
  'Poll a Canva design resize job and emit when it reaches success or failed after the initial baseline.',
  'jobId',
  jobId => `/resizes/${encodeSegment(jobId)}`,
  'designResizeJobStatus',
  { job: { id: 'resize-1', status: 'success', design: { id: 'DAG123' } } },
)

export const canva = createPiece({
  displayName: 'Canva',
  description: 'Create, organize, comment on, autofill, upload, export, and monitor Canva designs and assets',
  logoUrl: 'https://weavz.io/integrations/canva.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Canva OAuth2',
    required: true,
    authUrl: 'https://www.canva.com/api/oauth/authorize',
    tokenUrl: 'https://api.canva.com/rest/v1/oauth/token',
    scope: [
      'openid',
      'profile',
      'profile:read',
      'asset:read',
      'asset:write',
      'brandtemplate:meta:read',
      'brandtemplate:content:read',
      'brandtemplate:content:write',
      'collaboration:event',
      'comment:read',
      'comment:write',
      'design:content:read',
      'design:content:write',
      'design:meta:read',
      'folder:read',
      'folder:write',
      'folder:permission:write',
    ],
    pkce: true,
    pkceMethod: 'S256',
  }),
  actions: [
    getUserAction,
    getUserCapabilitiesAction,
    getUserProfileAction,
    createDesignAction,
    listDesignsAction,
    getDesignAction,
    getDesignPagesAction,
    getDesignDatasetAction,
    getDesignExportFormatsAction,
    getDesignAnalyticsAction,
    getDesignAnalyticsViewersAction,
    getDesignAnalyticsViewsOverTimeAction,
    getDesignAnalyticsPageViewsAction,
    getDesignAnalyticsLinksAction,
    createExportJobAction,
    getExportJobAction,
    listBrandTemplatesAction,
    getBrandTemplateAction,
    getBrandTemplateDatasetAction,
    publishBrandTemplateAction,
    createAutofillJobAction,
    getAutofillJobAction,
    createDesignImportJobAction,
    getDesignImportJobAction,
    createUrlDesignImportJobAction,
    getUrlDesignImportJobAction,
    createDesignMergeJobAction,
    getDesignMergeJobAction,
    createDesignResizeJobAction,
    getDesignResizeJobAction,
    createAssetUploadJobAction,
    getAssetUploadJobAction,
    createAssetUploadJobFromUrlAction,
    getAssetUploadJobFromUrlAction,
    getAssetAction,
    updateAssetAction,
    deleteAssetAction,
    createFolderAction,
    getFolderAction,
    updateFolderAction,
    deleteFolderAction,
    listFolderItemsAction,
    moveFolderItemAction,
    createCommentThreadAction,
    createCommentReplyAction,
    getCommentThreadAction,
    listCommentRepliesAction,
    getCommentReplyAction,
    getWebhookPublicKeysAction,
    customApiCallAction,
  ],
  triggers: [
    webhookReceivedTrigger,
    typedWebhookTrigger('comment_notification_received', 'Comment Notification Received', ['comment', 'design_mention', 'suggestion'], { type: 'comment', payload: { design_id: 'DAG123', comment_id: 'comment-1' } }),
    typedWebhookTrigger('share_notification_received', 'Share Notification Received', ['share_design', 'share_folder'], { type: 'share_design', payload: { design_id: 'DAG123' } }),
    typedWebhookTrigger('design_approval_notification_received', 'Design Approval Notification Received', ['design_approval_requested', 'design_approval_response', 'design_approval_reviewer_invalidated'], { type: 'design_approval_response', payload: { design_id: 'DAG123' } }),
    folderItemsChangedTrigger,
    exportJobCompletedTrigger,
    autofillJobCompletedTrigger,
    designImportJobCompletedTrigger,
    urlDesignImportJobCompletedTrigger,
    designMergeJobCompletedTrigger,
    designResizeJobCompletedTrigger,
  ],
})
