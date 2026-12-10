import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ── Metabase API helper ───────────────────────────────────────────────

interface MetabaseAuth {
  baseUrl: string
  apiKey: string
  embeddingKey?: string
}

type JsonObject = Record<string, unknown>

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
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
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQuery(url: URL, queryParams?: JsonObject): void {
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

function normalizedApiPath(endpoint: string): string {
  return endpoint.replace(/^https?:\/\/[^/]+\/api\//i, '').replace(/^\/?api\/?/i, '').replace(/^\/+/, '')
}

function apiUrl(auth: MetabaseAuth, endpoint: string, queryParams?: JsonObject): URL {
  const url = new URL(`${auth.baseUrl.replace(/\/+$/, '')}/api/${normalizedApiPath(endpoint)}`)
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

async function metabaseRequest(
  auth: MetabaseAuth,
  endpoint: string,
  method = 'GET',
  body?: unknown,
  options?: { responseType?: 'json' | 'arraybuffer'; headers?: Record<string, string>; queryParams?: JsonObject },
): Promise<any> {
  const url = apiUrl(auth, endpoint, options?.queryParams)
  const headers: Record<string, string> = {
    'X-API-KEY': auth.apiKey,
    Accept: 'application/json',
    ...options?.headers,
  }
  if (body !== undefined && !['GET', 'HEAD'].includes(method)) headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'

  const response = await fetch(url.toString(), {
    method,
    headers,
    ...(body !== undefined && !['GET', 'HEAD'].includes(method) ? { body: JSON.stringify(body) } : {}),
  })

  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Metabase API error (${response.status}): ${error}`)
  }

  if (options?.responseType === 'arraybuffer') {
    return response.arrayBuffer()
  }
  return readBody(response)
}

function getAuth(context: any): MetabaseAuth {
  const raw = context.auth ?? context
  const auth = raw.props ?? raw
  const baseUrl = String(auth.baseUrl || '').trim()
  const apiKey = String(auth.apiKey || auth.secret_text || '').trim()
  if (!baseUrl || !apiKey) throw new Error('Metabase base URL and API key are required.')
  return {
    baseUrl,
    apiKey,
    embeddingKey: auth.embeddingKey,
  }
}

// ── Actions ───────────────────────────────────────────────────────────

const getQuestionAction = createAction({
  name: 'getQuestion',
  displayName: 'Get Question',
  description: 'Fetch the results of a Metabase question',
  requireAuth: true,
  props: {
    questionId: Property.ShortText({
      displayName: 'Metabase Question ID',
      required: true,
    }),
    parameters: Property.Object({
      displayName: 'Parameters (slug name -> value)',
      required: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { questionId, parameters } = context.propsValue as unknown as {
      questionId: string
      parameters?: Record<string, unknown>
    }
    const id = questionId.split('-')[0]

    const card = await metabaseRequest(auth, `card/${id}`)
    const cardParameters: any[] = card.parameters || []

    const mappedParams = cardParameters
      .filter((param: any) => parameters && parameters[param.slug] !== undefined)
      .map((param: any) => ({
        id: param.id,
        target: param.target,
        type: param.type,
        value: parameters![param.slug],
      }))

    const response = await metabaseRequest(auth, `card/${id}/query`, 'POST', {
      collection_preview: false,
      ignore_cache: false,
      parameters: mappedParams,
    })

    if (response.error) {
      throw new Error(response.error)
    }
    return response
  },
})

const getQuestionPngPreviewAction = createAction({
  name: 'getQuestionPngPreview',
  displayName: 'Get Question PNG Preview',
  description: 'Get a low-resolution PNG preview rendering of a Metabase card/question',
  requireAuth: true,
  props: {
    questionId: Property.ShortText({
      displayName: 'Metabase Question ID',
      required: true,
    }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { questionId } = context.propsValue as unknown as { questionId: string }
    const id = questionId.split('-')[0]

    const buffer = await metabaseRequest(auth, `pulse/preview_card_png/${id}`, 'GET', undefined, {
      responseType: 'arraybuffer',
      headers: { Accept: 'image/png' },
    })

    const bytes = new Uint8Array(buffer as ArrayBuffer)
    // Convert to base64 using platform-agnostic approach (works on CF Workers + Node.js)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i])
    }
    const base64 = btoa(binary)

    return {
      fileName: `metabase_question_${id}.png`,
      base64Content: base64,
      mimeType: 'image/png',
      sizeBytes: bytes.length,
    }
  },
})

const getDashboardQuestionsAction = createAction({
  name: 'getDashboardQuestions',
  displayName: 'Get Dashboard Questions',
  description: 'Execute all questions across all tabs in a Metabase dashboard and return consolidated results',
  requireAuth: true,
  props: {
    dashboardId: Property.ShortText({
      displayName: 'Metabase Dashboard ID',
      required: true,
    }),
    parameters: Property.Object({
      displayName: 'Parameters (slug name -> value)',
      description: 'Dashboard parameters to apply to all questions',
      required: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { dashboardId, parameters } = context.propsValue as unknown as {
      dashboardId: string
      parameters?: Record<string, unknown>
    }
    const id = dashboardId.split('-')[0]

    const dashboardData = await metabaseRequest(auth, `dashboard/${id}`)
    if (dashboardData.error) {
      throw new Error(`Error fetching dashboard: ${dashboardData.error}`)
    }

    const dashboardParameters: any[] = dashboardData.parameters || []

    const result: Record<string, any> = {
      dashboard_name: dashboardData.name || 'Unknown Dashboard',
      available_parameters: dashboardParameters.map((param: any) => ({
        id: param.id,
        name: param.name || 'Unknown',
        slug: param.slug || '',
        type: param.type || '',
        possible_values: param.values_source_config?.values || [],
      })),
      cards_results: {} as Record<string, any>,
    }

    for (const dashcard of dashboardData.dashcards || []) {
      const cardId = dashcard.card_id
      const dashcardId = dashcard.id
      if (!cardId) continue

      let cardName = 'Unknown'
      if (dashcard.card && typeof dashcard.card === 'object') {
        cardName = dashcard.card.name || `Card ${cardId}`
      }

      const cardParameters: any[] = []
      if (parameters && dashcard.parameter_mappings) {
        for (const mapping of dashcard.parameter_mappings) {
          const paramId = mapping.parameter_id
          const dashParam = dashboardParameters.find((p: any) => p.id === paramId)
          if (dashParam?.slug && parameters[dashParam.slug] !== undefined) {
            cardParameters.push({
              id: paramId,
              target: mapping.target,
              type: dashParam.type,
              value: parameters[dashParam.slug],
            })
          }
        }
      }

      try {
        const cardResult = await metabaseRequest(
          auth,
          `dashboard/${id}/dashcard/${dashcardId}/card/${cardId}/query/json`,
          'POST',
          { parameters: cardParameters },
        )
        result.cards_results[String(cardId)] = { name: cardName, data: cardResult }
      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'
        result.cards_results[String(cardId)] = { name: cardName, error: `Failed to execute: ${errorMessage}` }
      }
    }

    return result
  },
})

const embedQuestionAction = createAction({
  name: 'embedQuestion',
  displayName: 'Embed Question',
  description: 'Enable embedding for a Metabase question and configure parameters',
  requireAuth: true,
  props: {
    questionId: Property.ShortText({
      displayName: 'Metabase Question ID',
      required: true,
    }),
    enableEmbedding: Property.Checkbox({
      displayName: 'Enable Embedding',
      description: 'Whether to enable embedding for this question',
      required: true,
      defaultValue: true,
    }),
    parameterSettings: Property.Json({
      displayName: 'Parameter Settings',
      description: 'JSON object mapping parameter slugs to embedding mode: "disabled", "enabled", or "locked". Example: {"date_filter": "enabled", "category": "locked"}',
      required: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { questionId, enableEmbedding, parameterSettings } = context.propsValue as unknown as {
      questionId: string
      enableEmbedding: boolean
      parameterSettings?: Record<string, string>
    }
    const id = questionId.split('-')[0]

    const card = await metabaseRequest(auth, `card/${id}`)
    const parameters: any[] = card.parameters || []

    const updatePayload: Record<string, any> = {
      ...card,
      enable_embedding: enableEmbedding,
    }

    if (parameterSettings && parameters.length > 0) {
      const embeddingParams: Record<string, string> = {}
      for (const param of parameters) {
        embeddingParams[param.slug] = parameterSettings[param.slug] || 'disabled'
      }
      updatePayload.embedding_params = embeddingParams
    }

    const response = await metabaseRequest(auth, `card/${id}`, 'PUT', updatePayload)
    if (response.error) {
      throw new Error(response.error)
    }

    return {
      success: true,
      message: enableEmbedding
        ? 'Question embedding has been enabled successfully'
        : 'Question embedding has been disabled successfully',
      embeddingParams: enableEmbedding ? updatePayload.embedding_params : {},
    }
  },
})

const getEmbedUrlAction = createAction({
  name: 'getEmbedUrl',
  displayName: 'Get Embed URL',
  description: 'Generate a static embedding URL for a Metabase question (requires embedding key)',
  requireAuth: true,
  props: {
    questionId: Property.ShortText({
      displayName: 'Metabase Question ID',
      required: true,
    }),
    parameters: Property.Object({
      displayName: 'Parameters (slug name -> value)',
      description: 'Parameters to embed in the signed URL',
      required: false,
    }),
    expirationMinutes: Property.Number({
      displayName: 'Expiration (minutes)',
      description: 'How long the embed URL is valid',
      required: false,
      defaultValue: 10,
    }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { questionId, parameters, expirationMinutes } = context.propsValue as unknown as {
      questionId: string
      parameters?: Record<string, unknown>
      expirationMinutes?: number
    }

    if (!auth.embeddingKey) {
      throw new Error('Embedding key is required. Set it in your Metabase connection settings.')
    }

    const id = parseInt(questionId.split('-')[0])
    const exp = Math.round(Date.now() / 1000) + (expirationMinutes ?? 10) * 60

    // Build JWT payload
    const payload = {
      resource: { question: id },
      params: parameters || {},
      exp,
    }

    // Sign JWT using Web Crypto (HMAC-SHA256) — works on both CF Workers and Node.js
    const header = { alg: 'HS256', typ: 'JWT' }
    const enc = new TextEncoder()

    const toBase64Url = (data: string) =>
      btoa(data).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

    const headerB64 = toBase64Url(JSON.stringify(header))
    const payloadB64 = toBase64Url(JSON.stringify(payload))
    const signingInput = `${headerB64}.${payloadB64}`

    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(auth.embeddingKey),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign('HMAC', key, enc.encode(signingInput))
    const sigBytes = new Uint8Array(signature)
    let sigBinary = ''
    for (let i = 0; i < sigBytes.length; i++) {
      sigBinary += String.fromCharCode(sigBytes[i])
    }
    const signatureB64 = toBase64Url(sigBinary)

    const token = `${signingInput}.${signatureB64}`
    const baseUrl = auth.baseUrl.replace(/\/+$/, '')
    const embedUrl = `${baseUrl}/embed/question/${token}#bordered=true&titled=true`

    return {
      embedUrl,
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
    }
  },
})

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function exportExtension(format: string): string {
  if (format === 'xlsx') return 'xlsx'
  if (format === 'csv') return 'csv'
  if (format === 'json') return 'json'
  return 'bin'
}

const listCardsAction = createAction({
  name: 'list_cards',
  displayName: 'List Cards',
  description: 'List Metabase cards/questions.',
  requireAuth: true,
  props: {
    f: Property.ShortText({ displayName: 'Filter', description: 'Optional Metabase card list filter', required: false }),
  },
  async run(context) {
    const auth = getAuth(context)
    const props = context.propsValue as unknown as JsonObject
    return metabaseRequest(auth, 'card', 'GET', undefined, { queryParams: cleanBody({ f: props.f }) })
  },
})

const getCardAction = createAction({
  name: 'get_card',
  displayName: 'Get Card',
  description: 'Get a saved question/card by ID.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { cardId } = context.propsValue as unknown as { cardId: string }
    return metabaseRequest(auth, `card/${encodeSegment(cardId)}`)
  },
})

const createCardAction = createAction({
  name: 'create_card',
  displayName: 'Create Card',
  description: 'Create a saved Metabase question/card.',
  requireAuth: true,
  props: {
    card: Property.Json({ displayName: 'Card', required: true }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { card } = context.propsValue as unknown as { card: JsonObject }
    return metabaseRequest(auth, 'card', 'POST', card)
  },
})

const updateCardAction = createAction({
  name: 'update_card',
  displayName: 'Update Card',
  description: 'Update a saved Metabase question/card.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    card: Property.Json({ displayName: 'Card Update', required: true }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { cardId, card } = context.propsValue as unknown as { cardId: string; card: JsonObject }
    return metabaseRequest(auth, `card/${encodeSegment(cardId)}`, 'PUT', card)
  },
})

const deleteCardAction = createAction({
  name: 'delete_card',
  displayName: 'Delete Card',
  description: 'Delete a saved Metabase question/card.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { cardId } = context.propsValue as unknown as { cardId: string }
    return metabaseRequest(auth, `card/${encodeSegment(cardId)}`, 'DELETE')
  },
})

const queryCardAction = createAction({
  name: 'query_card',
  displayName: 'Query Card',
  description: 'Execute a saved card/question through the official card query endpoint.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    parameters: Property.Json({ displayName: 'Parameters', required: false }),
    ignoreCache: Property.Checkbox({ displayName: 'Ignore Cache', required: false }),
  },
  async run(context) {
    const auth = getAuth(context)
    const props = context.propsValue as unknown as { cardId: string; parameters?: unknown[]; ignoreCache?: boolean }
    return metabaseRequest(auth, `card/${encodeSegment(props.cardId)}/query`, 'POST', {
      collection_preview: false,
      ignore_cache: Boolean(props.ignoreCache),
      parameters: props.parameters ?? [],
    })
  },
})

const exportCardAction = createAction({
  name: 'export_card',
  displayName: 'Export Card Query',
  description: 'Execute and export a saved card/query as JSON, CSV, or XLSX.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    exportFormat: Property.StaticDropdown({
      displayName: 'Export Format',
      required: true,
      defaultValue: 'json',
      options: { options: ['json', 'csv', 'xlsx'].map(value => ({ label: value, value })) },
    }),
    parameters: Property.Json({ displayName: 'Parameters', required: false }),
  },
  async run(context) {
    const auth = getAuth(context)
    const props = context.propsValue as unknown as { cardId: string; exportFormat: string; parameters?: unknown[] }
    const buffer = await metabaseRequest(auth, `card/${encodeSegment(props.cardId)}/query/${encodeSegment(props.exportFormat)}`, 'POST', {
      parameters: props.parameters ?? [],
    }, { responseType: 'arraybuffer', headers: { Accept: '*/*' } })
    const bytes = new Uint8Array(buffer as ArrayBuffer)
    const file = await context.files.write(fileWriteInput(context, `metabase-card-${props.cardId}.${exportExtension(props.exportFormat)}`, bytes))
    return { file, sizeBytes: bytes.length, exportFormat: props.exportFormat }
  },
})

const listDashboardsAction = createAction({
  name: 'list_dashboards',
  displayName: 'List Dashboards',
  description: 'List Metabase dashboards.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'dashboard')
  },
})

const getDashboardAction = createAction({
  name: 'get_dashboard',
  displayName: 'Get Dashboard',
  description: 'Get a dashboard by ID.',
  requireAuth: true,
  props: {
    dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }),
  },
  async run(context) {
    const { dashboardId } = context.propsValue as unknown as { dashboardId: string }
    return metabaseRequest(getAuth(context), `dashboard/${encodeSegment(dashboardId)}`)
  },
})

const createDashboardAction = createAction({
  name: 'create_dashboard',
  displayName: 'Create Dashboard',
  description: 'Create a Metabase dashboard.',
  requireAuth: true,
  props: {
    dashboard: Property.Json({ displayName: 'Dashboard', required: true }),
  },
  async run(context) {
    const { dashboard } = context.propsValue as unknown as { dashboard: JsonObject }
    return metabaseRequest(getAuth(context), 'dashboard', 'POST', dashboard)
  },
})

const updateDashboardAction = createAction({
  name: 'update_dashboard',
  displayName: 'Update Dashboard',
  description: 'Update a Metabase dashboard.',
  requireAuth: true,
  props: {
    dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }),
    dashboard: Property.Json({ displayName: 'Dashboard Update', required: true }),
  },
  async run(context) {
    const { dashboardId, dashboard } = context.propsValue as unknown as { dashboardId: string; dashboard: JsonObject }
    return metabaseRequest(getAuth(context), `dashboard/${encodeSegment(dashboardId)}`, 'PUT', dashboard)
  },
})

const deleteDashboardAction = createAction({
  name: 'delete_dashboard',
  displayName: 'Delete Dashboard',
  description: 'Delete a Metabase dashboard.',
  requireAuth: true,
  props: {
    dashboardId: Property.ShortText({ displayName: 'Dashboard ID', required: true }),
  },
  async run(context) {
    const { dashboardId } = context.propsValue as unknown as { dashboardId: string }
    return metabaseRequest(getAuth(context), `dashboard/${encodeSegment(dashboardId)}`, 'DELETE')
  },
})

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Metabase collections.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'collection')
  },
})

const getCollectionAction = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Get a Metabase collection by ID.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
  },
  async run(context) {
    const { collectionId } = context.propsValue as unknown as { collectionId: string }
    return metabaseRequest(getAuth(context), `collection/${encodeSegment(collectionId)}`)
  },
})

const createCollectionAction = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Metabase collection.',
  requireAuth: true,
  props: {
    collection: Property.Json({ displayName: 'Collection', required: true }),
  },
  async run(context) {
    const { collection } = context.propsValue as unknown as { collection: JsonObject }
    return metabaseRequest(getAuth(context), 'collection', 'POST', collection)
  },
})

const updateCollectionAction = createAction({
  name: 'update_collection',
  displayName: 'Update Collection',
  description: 'Update a Metabase collection.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    collection: Property.Json({ displayName: 'Collection Update', required: true }),
  },
  async run(context) {
    const { collectionId, collection } = context.propsValue as unknown as { collectionId: string; collection: JsonObject }
    return metabaseRequest(getAuth(context), `collection/${encodeSegment(collectionId)}`, 'PUT', collection)
  },
})

const deleteCollectionAction = createAction({
  name: 'delete_collection',
  displayName: 'Delete Collection',
  description: 'Delete a Metabase collection.',
  requireAuth: true,
  props: {
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
  },
  async run(context) {
    const { collectionId } = context.propsValue as unknown as { collectionId: string }
    return metabaseRequest(getAuth(context), `collection/${encodeSegment(collectionId)}`, 'DELETE')
  },
})

const searchItemsAction = createAction({
  name: 'search_items',
  displayName: 'Search Items',
  description: 'Search across Metabase cards, dashboards, collections, models, and other indexed items.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    models: Property.Array({ displayName: 'Models', description: 'Optional model names such as card, dashboard, collection, dataset.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return metabaseRequest(getAuth(context), 'search', 'GET', undefined, {
      queryParams: cleanBody({
        q: props.query,
        models: Array.isArray(props.models) ? props.models.map(String).join(',') : undefined,
        limit: props.limit,
      }),
    })
  },
})

const executeDatasetQueryAction = createAction({
  name: 'execute_dataset_query',
  displayName: 'Execute Dataset Query',
  description: 'Run a Metabase dataset query payload.',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Dataset Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: JsonObject }
    return metabaseRequest(getAuth(context), 'dataset', 'POST', query)
  },
})

const executeNativeQueryAction = createAction({
  name: 'execute_native_query',
  displayName: 'Execute Native Query',
  description: 'Run a native SQL query through Metabase. Use the official dataset/native request shape.',
  requireAuth: true,
  props: {
    databaseId: Property.Number({ displayName: 'Database ID', required: true }),
    sql: Property.LongText({ displayName: 'SQL', required: true }),
    parameters: Property.Json({ displayName: 'Parameters', required: false }),
    templateTags: Property.Json({ displayName: 'Template Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return metabaseRequest(getAuth(context), 'dataset/native', 'POST', cleanBody({
      database: props.databaseId,
      query: props.sql,
      parameters: props.parameters ?? [],
      template_tags: props.templateTags,
    }))
  },
})

const exportDatasetAction = createAction({
  name: 'export_dataset_query',
  displayName: 'Export Dataset Query',
  description: 'Run and export an arbitrary dataset query as JSON, CSV, or XLSX.',
  requireAuth: true,
  props: {
    exportFormat: Property.StaticDropdown({
      displayName: 'Export Format',
      required: true,
      defaultValue: 'json',
      options: { options: ['json', 'csv', 'xlsx'].map(value => ({ label: value, value })) },
    }),
    query: Property.Json({ displayName: 'Dataset Query', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { exportFormat: string; query: JsonObject }
    const buffer = await metabaseRequest(getAuth(context), `dataset/${encodeSegment(props.exportFormat)}`, 'POST', props.query, {
      responseType: 'arraybuffer',
      headers: { Accept: '*/*' },
    })
    const bytes = new Uint8Array(buffer as ArrayBuffer)
    const file = await context.files.write(fileWriteInput(context, `metabase-dataset.${exportExtension(props.exportFormat)}`, bytes))
    return { file, sizeBytes: bytes.length, exportFormat: props.exportFormat }
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Metabase users.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'user')
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Metabase user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return metabaseRequest(getAuth(context), `user/${encodeSegment(userId)}`)
  },
})

const createUserAction = createAction({
  name: 'create_user',
  displayName: 'Create User',
  description: 'Create a Metabase user.',
  requireAuth: true,
  props: {
    user: Property.Json({ displayName: 'User', required: true }),
  },
  async run(context) {
    const { user } = context.propsValue as unknown as { user: JsonObject }
    return metabaseRequest(getAuth(context), 'user', 'POST', user)
  },
})

const updateUserAction = createAction({
  name: 'update_user',
  displayName: 'Update User',
  description: 'Update a Metabase user.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    user: Property.Json({ displayName: 'User Update', required: true }),
  },
  async run(context) {
    const { userId, user } = context.propsValue as unknown as { userId: string; user: JsonObject }
    return metabaseRequest(getAuth(context), `user/${encodeSegment(userId)}`, 'PUT', user)
  },
})

const listPermissionGroupsAction = createAction({
  name: 'list_permission_groups',
  displayName: 'List Permission Groups',
  description: 'List Metabase permission groups.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'permissions/group')
  },
})

const createPermissionGroupAction = createAction({
  name: 'create_permission_group',
  displayName: 'Create Permission Group',
  description: 'Create a Metabase permission group.',
  requireAuth: true,
  props: {
    group: Property.Json({ displayName: 'Group', required: true }),
  },
  async run(context) {
    const { group } = context.propsValue as unknown as { group: JsonObject }
    return metabaseRequest(getAuth(context), 'permissions/group', 'POST', group)
  },
})

const listChannelsAction = createAction({
  name: 'list_channels',
  displayName: 'List Notification Channels',
  description: 'List Metabase notification channels, including webhook channels for alerts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'channel')
  },
})

const createChannelAction = createAction({
  name: 'create_channel',
  displayName: 'Create Notification Channel',
  description: 'Create a Metabase notification channel such as an alert webhook target.',
  requireAuth: true,
  props: {
    channel: Property.Json({ displayName: 'Channel', required: true }),
  },
  async run(context) {
    const { channel } = context.propsValue as unknown as { channel: JsonObject }
    return metabaseRequest(getAuth(context), 'channel', 'POST', channel)
  },
})

const updateChannelAction = createAction({
  name: 'update_channel',
  displayName: 'Update Notification Channel',
  description: 'Update a Metabase notification channel.',
  requireAuth: true,
  props: {
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
    channel: Property.Json({ displayName: 'Channel Update', required: true }),
  },
  async run(context) {
    const { channelId, channel } = context.propsValue as unknown as { channelId: string; channel: JsonObject }
    return metabaseRequest(getAuth(context), `channel/${encodeSegment(channelId)}`, 'PUT', channel)
  },
})

const testChannelAction = createAction({
  name: 'test_channel',
  displayName: 'Test Notification Channel',
  description: 'Test a Metabase notification channel payload.',
  requireAuth: true,
  props: {
    channel: Property.Json({ displayName: 'Channel Test Payload', required: true }),
  },
  async run(context) {
    const { channel } = context.propsValue as unknown as { channel: JsonObject }
    return metabaseRequest(getAuth(context), 'channel/test', 'POST', channel)
  },
})

const listNotificationsAction = createAction({
  name: 'list_notifications',
  displayName: 'List Notifications',
  description: 'List Metabase notifications.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'notification')
  },
})

const getNotificationAction = createAction({
  name: 'get_notification',
  displayName: 'Get Notification',
  description: 'Get a Metabase notification by ID.',
  requireAuth: true,
  props: {
    notificationId: Property.ShortText({ displayName: 'Notification ID', required: true }),
  },
  async run(context) {
    const { notificationId } = context.propsValue as unknown as { notificationId: string }
    return metabaseRequest(getAuth(context), `notification/${encodeSegment(notificationId)}`)
  },
})

const createNotificationAction = createAction({
  name: 'create_notification',
  displayName: 'Create Notification',
  description: 'Create a Metabase notification.',
  requireAuth: true,
  props: {
    notification: Property.Json({ displayName: 'Notification', required: true }),
  },
  async run(context) {
    const { notification } = context.propsValue as unknown as { notification: JsonObject }
    return metabaseRequest(getAuth(context), 'notification', 'POST', notification)
  },
})

const updateNotificationAction = createAction({
  name: 'update_notification',
  displayName: 'Update Notification',
  description: 'Update a Metabase notification.',
  requireAuth: true,
  props: {
    notificationId: Property.ShortText({ displayName: 'Notification ID', required: true }),
    notification: Property.Json({ displayName: 'Notification Update', required: true }),
  },
  async run(context) {
    const { notificationId, notification } = context.propsValue as unknown as { notificationId: string; notification: JsonObject }
    return metabaseRequest(getAuth(context), `notification/${encodeSegment(notificationId)}`, 'PUT', notification)
  },
})

const sendNotificationAction = createAction({
  name: 'send_notification',
  displayName: 'Send Notification',
  description: 'Send a Metabase notification immediately.',
  requireAuth: true,
  props: {
    notificationId: Property.ShortText({ displayName: 'Notification ID', required: false }),
    payload: Property.Json({ displayName: 'Payload', required: false }),
  },
  async run(context) {
    const { notificationId, payload } = context.propsValue as unknown as { notificationId?: string; payload?: JsonObject }
    const endpoint = notificationId ? `notification/${encodeSegment(notificationId)}/send` : 'notification/send'
    return metabaseRequest(getAuth(context), endpoint, 'POST', payload ?? {})
  },
})

const listAlertsAction = createAction({
  name: 'list_alerts',
  displayName: 'List Alerts',
  description: 'List Metabase alerts.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'alert')
  },
})

const getAlertAction = createAction({
  name: 'get_alert',
  displayName: 'Get Alert',
  description: 'Get a Metabase alert by ID.',
  requireAuth: true,
  props: {
    alertId: Property.ShortText({ displayName: 'Alert ID', required: true }),
  },
  async run(context) {
    const { alertId } = context.propsValue as unknown as { alertId: string }
    return metabaseRequest(getAuth(context), `alert/${encodeSegment(alertId)}`)
  },
})

const listPulsesAction = createAction({
  name: 'list_pulses',
  displayName: 'List Pulses',
  description: 'List Metabase pulses/dashboard subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return metabaseRequest(getAuth(context), 'pulse')
  },
})

const getPulseAction = createAction({
  name: 'get_pulse',
  displayName: 'Get Pulse',
  description: 'Get a Metabase pulse/dashboard subscription by ID.',
  requireAuth: true,
  props: {
    pulseId: Property.ShortText({ displayName: 'Pulse ID', required: true }),
  },
  async run(context) {
    const { pulseId } = context.propsValue as unknown as { pulseId: string }
    return metabaseRequest(getAuth(context), `pulse/${encodeSegment(pulseId)}`)
  },
})

const createPulseAction = createAction({
  name: 'create_pulse',
  displayName: 'Create Pulse',
  description: 'Create a Metabase pulse/dashboard subscription.',
  requireAuth: true,
  props: {
    pulse: Property.Json({ displayName: 'Pulse', required: true }),
  },
  async run(context) {
    const { pulse } = context.propsValue as unknown as { pulse: JsonObject }
    return metabaseRequest(getAuth(context), 'pulse', 'POST', pulse)
  },
})

const updatePulseAction = createAction({
  name: 'update_pulse',
  displayName: 'Update Pulse',
  description: 'Update a Metabase pulse/dashboard subscription.',
  requireAuth: true,
  props: {
    pulseId: Property.ShortText({ displayName: 'Pulse ID', required: true }),
    pulse: Property.Json({ displayName: 'Pulse Update', required: true }),
  },
  async run(context) {
    const { pulseId, pulse } = context.propsValue as unknown as { pulseId: string; pulse: JsonObject }
    return metabaseRequest(getAuth(context), `pulse/${encodeSegment(pulseId)}`, 'PUT', pulse)
  },
})

const testPulseAction = createAction({
  name: 'test_pulse',
  displayName: 'Test Pulse',
  description: 'Test a Metabase pulse/dashboard subscription payload.',
  requireAuth: true,
  props: {
    pulse: Property.Json({ displayName: 'Pulse Test Payload', required: true }),
  },
  async run(context) {
    const { pulse } = context.propsValue as unknown as { pulse: JsonObject }
    return metabaseRequest(getAuth(context), 'pulse/test', 'POST', pulse)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to any Metabase endpoint',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    path: Property.ShortText({
      displayName: 'API Path',
      description: 'Path after /api/ (e.g. "card/1" or "dashboard/5")',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Request Body',
      description: 'JSON body for POST/PUT/PATCH requests',
      required: false,
    }),
    queryParams: Property.Object({
      displayName: 'Query Parameters',
      required: false,
    }),
    failsafe: Property.Checkbox({
      displayName: 'No Error on Failure',
      required: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context)
    const { method, path, body, queryParams, failsafe } = context.propsValue as unknown as {
      method: string
      path: string
      body?: JsonObject
      queryParams?: JsonObject
      failsafe?: boolean
    }

    const normalizedMethod = String(method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(normalizedMethod as typeof CUSTOM_API_METHODS[number])) {
      throw new Error(`Unsupported Metabase HTTP method: ${normalizedMethod}`)
    }
    try {
      return await metabaseRequest(auth, path, normalizedMethod, body || undefined, { queryParams })
    } catch (error) {
      if (failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function itemMarker(item: JsonObject): string {
  return String(item.updated_at ?? item.updatedAt ?? item.last_viewed_at ?? item.created_at ?? item.name ?? item.status ?? '')
}

function itemId(item: JsonObject): string {
  return String(item.id ?? item.card_id ?? item.dashboard_id ?? item.alert_id ?? JSON.stringify(item).slice(0, 120))
}

async function pollItems(store: PollingStore, key: string, items: JsonObject[], prefix: string): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(key)) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const id = itemId(item)
    const marker = itemMarker(item)
    next[id] = marker
    if (previous[id] !== undefined && previous[id] !== marker) {
      changed.push({ ...item, _dedupe_key: `${prefix}:${id}:${marker}` })
    }
  }
  await store.put(key, next)
  return changed
}

function arrayItems(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonObject => Boolean(objectValue(item)))
  const data = objectValue(value)?.data ?? objectValue(value)?.items
  return Array.isArray(data) ? data.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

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

function queryValue(query: unknown, name: string): string | undefined {
  const value = objectValue(query)?.[name]
  return hasValue(value) ? String(value) : undefined
}

function sharedSecretMatches(context: any, sharedSecret?: string): boolean | undefined {
  if (!sharedSecret) return undefined
  const body = webhookBody(context)
  const headers = objectValue(context.payload?.headers)
  const query = context.payload?.query ?? context.payload?.queryParams
  return [
    headerValue(headers, 'x-metabase-weavz-secret'),
    headerValue(headers, 'x-weavz-secret'),
    queryValue(query, 'secret'),
    objectValue(body)?.secret,
  ].some(value => value === sharedSecret)
}

const alertWebhookInstructions = `## Setup Instructions

Create a Metabase alert webhook channel in Admin > Settings > Webhooks, then create an alert on a question and choose that webhook destination.

Webhook URL:

\`{{webhookUrl}}\`

Metabase's public docs describe webhook URL/header/query API-key options but do not define a request signature. If you need shared-secret checking, add a query parameter such as \`?secret=<value>\` or configure a webhook header with the same value.`

const alertWebhookReceivedTrigger = createTrigger({
  name: 'alert_webhook_received',
  displayName: 'Alert Webhook Received',
  description: 'Receive Metabase alert webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({ value: alertWebhookInstructions }),
    sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
    requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
    cardId: Property.ShortText({ displayName: 'Card ID', required: false }),
  },
  sampleData: { alert_id: 1, card_id: 42, alert_name: 'Revenue crossed goal', data: [{ value: 123 }] },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { sharedSecret?: string; requireSharedSecret?: boolean; cardId?: string }
    const secretVerified = sharedSecretMatches(context, props.sharedSecret)
    if (props.requireSharedSecret && secretVerified !== true) return []
    const body = webhookBody(context)
    if (props.cardId && String(body.card_id ?? body.cardId ?? '') !== props.cardId) return []
    return [{
      ...body,
      _dedupe_key: `metabase:alert:${body.alert_id ?? body.alertId ?? body.card_id ?? JSON.stringify(body).slice(0, 120)}:${body.sent_at ?? body.timestamp ?? ''}`,
      ...(secretVerified !== undefined ? { _shared_secret_verified: secretVerified } : {}),
    }]
  },
})

const cardUpdatedTrigger = createTrigger({
  name: 'card_updated',
  displayName: 'Card Updated',
  description: 'Poll cards/questions and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 42, name: 'Revenue by week', updated_at: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('cards', {})
  },
  async onDisable(context) {
    await context.store.delete('cards')
  },
  async run(context) {
    const cards = await metabaseRequest(getAuth(context), 'card')
    return pollItems(context.store, 'cards', arrayItems(cards), 'metabase:card')
  },
})

const dashboardUpdatedTrigger = createTrigger({
  name: 'dashboard_updated',
  displayName: 'Dashboard Updated',
  description: 'Poll dashboards and emit changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 5, name: 'Executive dashboard', updated_at: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('dashboards', {})
  },
  async onDisable(context) {
    await context.store.delete('dashboards')
  },
  async run(context) {
    const dashboards = await metabaseRequest(getAuth(context), 'dashboard')
    return pollItems(context.store, 'dashboards', arrayItems(dashboards), 'metabase:dashboard')
  },
})

// ── Piece definition ──────────────────────────────────────────────────

export const metabase = createPiece({
  displayName: 'Metabase',
  description: 'The simplest way to ask questions and learn from data',
  logoUrl: 'https://cdn.activepieces.com/pieces/metabase.png',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Metabase Authentication',
    description: 'Connect to your Metabase instance with an API key',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'Metabase API Base URL',
        description: 'Your Metabase instance URL (e.g. https://metabase.example.com)',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Generate one on your Metabase instance (Settings → Authentication → API Keys)',
        required: true,
      }),
      embeddingKey: Property.ShortText({
        displayName: 'Embedding Key',
        description: 'Needed for generating embed URLs (Settings → Embedding → Static Embedding)',
        required: false,
      }),
    },
  }),
  actions: [
    listCardsAction,
    getCardAction,
    createCardAction,
    updateCardAction,
    deleteCardAction,
    queryCardAction,
    exportCardAction,
    listDashboardsAction,
    getDashboardAction,
    createDashboardAction,
    updateDashboardAction,
    deleteDashboardAction,
    listCollectionsAction,
    getCollectionAction,
    createCollectionAction,
    updateCollectionAction,
    deleteCollectionAction,
    searchItemsAction,
    executeDatasetQueryAction,
    executeNativeQueryAction,
    exportDatasetAction,
    listUsersAction,
    getUserAction,
    createUserAction,
    updateUserAction,
    listPermissionGroupsAction,
    createPermissionGroupAction,
    listChannelsAction,
    createChannelAction,
    updateChannelAction,
    testChannelAction,
    listNotificationsAction,
    getNotificationAction,
    createNotificationAction,
    updateNotificationAction,
    sendNotificationAction,
    listAlertsAction,
    getAlertAction,
    listPulsesAction,
    getPulseAction,
    createPulseAction,
    updatePulseAction,
    testPulseAction,
    getQuestionAction,
    getQuestionPngPreviewAction,
    getDashboardQuestionsAction,
    embedQuestionAction,
    getEmbedUrlAction,
    customApiCallAction,
  ],
  triggers: [
    alertWebhookReceivedTrigger,
    cardUpdatedTrigger,
    dashboardUpdatedTrigger,
  ],
})
