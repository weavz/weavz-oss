import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://platform.reducto.ai'

type JsonObject = Record<string, unknown>
type QueryValue = string | number | boolean | undefined

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as JsonObject).length === 0) continue
    result[key] = value
  }
  return result
}

function asStringArray(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return []
  const values = Array.isArray(value) ? value : String(value).split(/[\n,]/)
  return values.map(item => String(item).trim()).filter(Boolean)
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(Math.trunc(number), min), max)
}

function mergeJson(target: JsonObject, extra: unknown, fieldName: string): JsonObject {
  if (!extra) return target
  if (typeof extra !== 'object' || Array.isArray(extra)) throw new Error(`${fieldName} must be a JSON object.`)
  return { ...target, ...(extra as JsonObject) }
}

async function reductoRequest(apiKey: string, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let data: unknown = text
  if (text && (response.headers.get('content-type') ?? '').includes('json')) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) {
    const detail = typeof data === 'string' ? data : JSON.stringify(data)
    throw new Error(`Reducto API error (${response.status}): ${detail}`)
  }
  return data
}

type ParseProps = {
  input: string
  chunkMode?: string
  tableOutputFormat?: string
  summarizeFigures?: boolean
  intelligentOrdering?: boolean
  agenticScopes?: string[]
  advancedChartAgent?: boolean
  filterBlocks?: string[]
  addPageMarkers?: boolean
  pageStart?: number
  pageEnd?: number
  returnImages?: string[]
  returnOcrData?: boolean
  forceUrlResult?: boolean
  persistResults?: boolean
  timeoutSeconds?: number
  documentPassword?: string
  extraOptionsJson?: JsonObject
  queuePriority?: string
}

function parseBody(props: ParseProps, asyncMode: boolean): JsonObject {
  const body: JsonObject = { input: props.input }

  const agentic = asStringArray(props.agenticScopes).map(scope => {
    const entry: JsonObject = { scope }
    if (scope === 'figure' && props.advancedChartAgent) entry.advanced_chart_agent = true
    return entry
  })
  const enhance = compact({
    summarize_figures: props.summarizeFigures,
    intelligent_ordering: props.intelligentOrdering,
    agentic,
  })
  if (Object.keys(enhance).length > 0) body.enhance = enhance

  const retrieval = compact({
    chunking: props.chunkMode ? { chunk_mode: props.chunkMode } : undefined,
    filter_blocks: asStringArray(props.filterBlocks),
  })
  if (Object.keys(retrieval).length > 0) body.retrieval = retrieval

  const formatting = compact({
    table_output_format: props.tableOutputFormat,
    add_page_markers: props.addPageMarkers,
  })
  if (Object.keys(formatting).length > 0) body.formatting = formatting

  const pageRange = hasValue(props.pageStart) || hasValue(props.pageEnd)
    ? compact({ start: props.pageStart, end: props.pageEnd })
    : undefined
  const settings = compact({
    page_range: pageRange,
    return_images: asStringArray(props.returnImages),
    return_ocr_data: props.returnOcrData,
    force_url_result: props.forceUrlResult,
    persist_results: props.persistResults,
    timeout: hasValue(props.timeoutSeconds) ? clampInt(props.timeoutSeconds, 120, 1, 900) : undefined,
    document_password: props.documentPassword,
  })
  if (Object.keys(settings).length > 0) body.settings = settings

  if (asyncMode) body.queue_priority = props.queuePriority || 'batch'
  return compact(mergeJson(body, props.extraOptionsJson, 'Extra Options JSON'))
}

const parseProps = {
  input: Property.ShortText({
    displayName: 'Input',
    description: 'Public URL, presigned URL, reducto:// upload file ID, or jobid:// previous parse job reference.',
    required: true,
  }),
  chunkMode: Property.StaticDropdown({
    displayName: 'Chunk Mode',
    description: 'How Reducto should chunk parsed content.',
    required: false,
    options: {
      options: [
        { label: 'Default', value: '' },
        { label: 'Disabled', value: 'disabled' },
        { label: 'Variable', value: 'variable' },
        { label: 'Page', value: 'page' },
        { label: 'Section', value: 'section' },
      ],
    },
  }),
  tableOutputFormat: Property.StaticDropdown({
    displayName: 'Table Output Format',
    required: false,
    defaultValue: 'dynamic',
    options: {
      options: [
        { label: 'Dynamic', value: 'dynamic' },
        { label: 'HTML', value: 'html' },
        { label: 'Markdown', value: 'md' },
        { label: 'JSON', value: 'json' },
        { label: 'CSV', value: 'csv' },
      ],
    },
  }),
  summarizeFigures: Property.Checkbox({
    displayName: 'Summarize Figures',
    description: 'Ask Reducto to summarize figures and images for embedding-ready content.',
    required: false,
  }),
  intelligentOrdering: Property.Checkbox({
    displayName: 'Intelligent Ordering',
    description: 'Improve reading order for complex layouts.',
    required: false,
  }),
  agenticScopes: Property.Array({
    displayName: 'Agentic Scopes',
    description: 'Optional scopes needing extra correction, such as text, table, or figure.',
    required: false,
  }),
  advancedChartAgent: Property.Checkbox({
    displayName: 'Advanced Chart Agent',
    description: 'When figure is in Agentic Scopes, request advanced chart extraction.',
    required: false,
  }),
  filterBlocks: Property.Array({
    displayName: 'Filter Blocks',
    description: 'Block types to omit from content/embed output, such as Header, Footer, or Page Number.',
    required: false,
  }),
  addPageMarkers: Property.Checkbox({
    displayName: 'Add Page Markers',
    required: false,
  }),
  pageStart: Property.Number({
    displayName: 'Page Start',
    description: 'Optional first page to process, using Reducto page numbering.',
    required: false,
  }),
  pageEnd: Property.Number({
    displayName: 'Page End',
    description: 'Optional last page to process, using Reducto page numbering.',
    required: false,
  }),
  returnImages: Property.Array({
    displayName: 'Return Images',
    description: 'Image categories to return, such as figure or table.',
    required: false,
  }),
  returnOcrData: Property.Checkbox({
    displayName: 'Return OCR Data',
    required: false,
  }),
  forceUrlResult: Property.Checkbox({
    displayName: 'Force URL Result',
    description: 'Always return large parse results by URL for consistent downstream handling.',
    required: false,
  }),
  persistResults: Property.Checkbox({
    displayName: 'Persist Results',
    description: 'Keep results indefinitely instead of the default temporary retention.',
    required: false,
  }),
  timeoutSeconds: Property.Number({
    displayName: 'Timeout Seconds',
    required: false,
  }),
  documentPassword: Property.ShortText({
    displayName: 'Document Password',
    description: 'Password for protected PDFs.',
    required: false,
  }),
  extraOptionsJson: Property.Json({
    displayName: 'Extra Options JSON',
    description: 'Advanced Reducto parse options merged into the request body.',
    required: false,
  }),
}

const parseDocumentAction = createAction({
  name: 'parse_document',
  displayName: 'Parse Document',
  description: 'Synchronously parse a document into structured chunks, blocks, OCR metadata, and optional images.',
  requireAuth: true,
  props: parseProps,
  async run(context) {
    const props = context.propsValue as unknown as ParseProps
    return reductoRequest(context.auth as unknown as string, '/parse', 'POST', parseBody(props, false))
  },
})

const startParseJobAction = createAction({
  name: 'start_parse_job',
  displayName: 'Start Parse Job',
  description: 'Start an asynchronous Reducto parse job for larger documents.',
  requireAuth: true,
  props: {
    ...parseProps,
    queuePriority: Property.StaticDropdown({
      displayName: 'Queue Priority',
      description: 'Use batch for non-urgent work or standard for normal queueing.',
      required: false,
      defaultValue: 'batch',
      options: {
        options: [
          { label: 'Batch', value: 'batch' },
          { label: 'Standard', value: 'standard' },
          { label: 'Auto', value: 'auto' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as ParseProps
    return reductoRequest(context.auth as unknown as string, '/parse_async', 'POST', parseBody(props, true))
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Retrieve an asynchronous Reducto job status and result.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { jobId } = context.propsValue as unknown as { jobId: string }
    return reductoRequest(context.auth as unknown as string, `/job/${encodeURIComponent(jobId)}`)
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List recent Reducto jobs with cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'next_cursor from the previous response.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 500 jobs per call.', required: false, defaultValue: 100 }),
    excludeConfigs: Property.Checkbox({ displayName: 'Exclude Configs', description: 'Exclude raw_config from the response to reduce size.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cursor?: string; limit?: number; excludeConfigs?: boolean }
    const params = new URLSearchParams()
    if (props.cursor) params.set('cursor', props.cursor)
    params.set('limit', String(clampInt(props.limit, 100, 1, 500)))
    if (props.excludeConfigs !== undefined) params.set('exclude_configs', String(props.excludeConfigs))
    return reductoRequest(context.auth as unknown as string, `/jobs?${params.toString()}`)
  },
})

export const reducto = createPiece({
  displayName: 'Reducto',
  description: 'Agentic document parsing API for OCR, layout, tables, figures, chunks, and job results.',
  logoUrl: 'https://reducto.ai/',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Reducto API key.',
    required: true,
  }),
  actions: [parseDocumentAction, startParseJobAction, getJobAction, listJobsAction],
  triggers: [],
})
