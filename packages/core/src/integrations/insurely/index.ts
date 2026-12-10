import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type InsurelyAuth = { authorizationToken: string; accountIdentifierHeader?: string; baseUrl?: string; version?: string; language?: string }

const DEFAULT_BASE_URL = 'https://api.insurely.com'
const DEFAULT_VERSION = '2025-01-01'

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseObject(value: unknown, label: string): JsonObject {
  if (isObject(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (isObject(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON object.`)
}

function normalizeBaseUrl(value?: string) {
  return normalizePublicHttpsServiceUrl(value, 'Insurely API Base URL', DEFAULT_BASE_URL)
}

function pathId(value: string, label: string) {
  if (!value?.trim()) throw new Error(`${label} is required.`)
  return encodeURIComponent(value.trim())
}

function addQuery(url: URL, query: JsonObject = {}) {
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function insurelyRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject; language?: string } = {}) {
  const props = customAuthProps<InsurelyAuth>(auth, 'Insurely authentication')
  const token = props.authorizationToken?.trim()
  if (!token) throw new Error('Insurely Authorization Token is required.')
  const url = new URL(`${normalizeBaseUrl(props.baseUrl)}${path}`)
  addQuery(url, options.query)
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'Authorization-token': token,
    'Insurely-Version': props.version?.trim() || DEFAULT_VERSION,
    Accept: 'application/json',
  }
  if (props.accountIdentifierHeader?.trim()) headers['client-id'] = props.accountIdentifierHeader.trim()
  const language = options.language || props.language
  if (language?.trim()) headers['insurely-language'] = language.trim()
  if (method !== 'GET') headers['Content-Type'] = 'application/json'
  const response = await fetch(url.toString(), {
    method,
    headers,
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Insurely API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const getCompaniesStatusAction = createAction({
  name: 'get_companies_status',
  displayName: 'Get Companies Status',
  description: 'Check Insurely insurance company availability before starting a collection.',
  requireAuth: true,
  props: {
    market: Property.StaticDropdown({
      displayName: 'Market',
      required: true,
      defaultValue: 'se',
      options: { options: [{ label: 'Sweden', value: 'se' }, { label: 'France', value: 'fr' }, { label: 'Lithuania', value: 'lt' }, { label: 'Latvia', value: 'lv' }] },
    }),
  },
  async run(context) {
    const { market } = context.propsValue as { market: string }
    return insurelyRequest(context.auth, `/${market}/insurance/companies/status`)
  },
})

const initiateCollectionAction = createAction({
  name: 'initiate_collection',
  displayName: 'Initiate Collection',
  description: 'Start a user-consented Insurely insurance data collection.',
  requireAuth: true,
  props: {
    market: Property.StaticDropdown({
      displayName: 'Market',
      required: true,
      defaultValue: 'se',
      options: { options: [{ label: 'Sweden', value: 'se' }, { label: 'France', value: 'fr' }, { label: 'Lithuania', value: 'lt' }, { label: 'Latvia', value: 'lv' }] },
    }),
    body: Property.Json({ displayName: 'Collection Request', required: true }),
  },
  async run(context) {
    const { market, body } = context.propsValue as { market: string; body: unknown }
    return insurelyRequest(context.auth, `/${market}/insurance/collection`, { method: 'POST', body: parseObject(body, 'Collection Request') })
  },
})

function collectionAction(name: string, displayName: string, description: string, suffix: string, method = 'GET') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      market: Property.StaticDropdown({
        displayName: 'Market',
        required: true,
        defaultValue: 'se',
        options: { options: [{ label: 'Sweden', value: 'se' }, { label: 'France', value: 'fr' }, { label: 'Lithuania', value: 'lt' }, { label: 'Latvia', value: 'lv' }] },
      }),
      collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
      language: Property.ShortText({ displayName: 'Language', description: 'Optional response language such as en, sv, fr, lt, or lv.', required: false }),
      body: Property.Json({ displayName: 'Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { market: string; collectionId: string; language?: string; body?: unknown }
      return insurelyRequest(context.auth, `/${props.market}/insurance/collection/${pathId(props.collectionId, 'Collection ID')}${suffix}`, {
        method,
        language: props.language,
        body: props.body ? parseObject(props.body, 'Body') : undefined,
      })
    },
  })
}

const collectionCompletedTrigger = createTrigger({
  name: 'collection_completed',
  displayName: 'Collection Completed',
  description: 'Poll one Insurely collection until it reaches a completed status after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    market: Property.StaticDropdown({
      displayName: 'Market',
      required: true,
      defaultValue: 'se',
      options: { options: [{ label: 'Sweden', value: 'se' }, { label: 'France', value: 'fr' }, { label: 'Lithuania', value: 'lt' }, { label: 'Latvia', value: 'lv' }] },
    }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
  },
  sampleData: { collectionId: 'collection_123', status: 'COMPLETED' },
  async onEnable(context) {
    await context.store.put(`insurely:${context.propsValue.collectionId}:seenStatus`, 'baseline')
  },
  async onDisable(context) {
    await context.store.delete(`insurely:${context.propsValue.collectionId}:seenStatus`)
  },
  async run(context) {
    const props = context.propsValue as { market: string; collectionId: string }
    const result = await insurelyRequest(context.auth, `/${props.market}/insurance/collection/${pathId(props.collectionId, 'Collection ID')}/status`)
    const status = isObject(result) ? String(result.status ?? result.collectionStatus ?? '') : ''
    const key = `insurely:${props.collectionId}:seenStatus`
    const lastStatus = await context.store.get(key)
    await context.store.put(key, status || 'unknown')
    if (lastStatus && ['COMPLETED', 'COMPLETED_PARTIAL', 'COMPLETED_EMPTY'].includes(status)) return [result]
    return []
  },
})

export const insurely = createPiece({
  displayName: 'Insurely',
  description: 'Collect and retrieve user-consented insurance policy data through Insurely Insurance APIs.',
  logoUrl: 'https://weavz.io/integrations/insurely.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Insurely API Token',
    description: 'Use the Insurely Authorization-token header value supplied for your API client.',
    required: true,
    props: {
      authorizationToken: PieceAuth.SecretText({ displayName: 'Authorization Token', required: true }),
      accountIdentifierHeader: Property.ShortText({ displayName: 'Account Identifier Header', description: 'Optional client-id request header if enabled for your Insurely account.', required: false }),
      version: Property.ShortText({ displayName: 'API Version', required: false, defaultValue: DEFAULT_VERSION }),
      language: Property.ShortText({ displayName: 'Default Language', required: false, defaultValue: 'en' }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    getCompaniesStatusAction,
    initiateCollectionAction,
    collectionAction('get_collection_status', 'Get Collection Status', 'Get the status and next required action for an Insurely collection.', '/status'),
    collectionAction('get_collection_data', 'Get Collection Data', 'Fetch collected insurance data. This can include policy and personal information, so use only after a completed collection.', '/data'),
    collectionAction('get_policy_document', 'Get Policy Document', 'Fetch an explicit policy document for a collection.', '/document'),
    collectionAction('add_supplement_information', 'Add Supplement Information', 'Submit supplemental information such as two-factor code or contact-form answers.', '/supplement-info', 'POST'),
    collectionAction('delete_collection', 'Delete Collection', 'Delete an Insurely collection by exact ID.', '', 'DELETE'),
  ],
  triggers: [collectionCompletedTrigger],
})
