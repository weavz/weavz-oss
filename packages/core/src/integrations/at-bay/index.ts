import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type AtBayAuth = { token: string; baseUrl?: string }

const DEFAULT_BASE_URL = 'https://api-demo.at-bay.com/v2'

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
  return normalizePublicHttpsServiceUrl(value, 'At-Bay API Base URL', DEFAULT_BASE_URL)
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

async function atBayRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const props = customAuthProps<AtBayAuth>(auth, 'At-Bay authentication')
  if (!props.token?.trim()) throw new Error('At-Bay bearer token is required.')
  const url = new URL(`${normalizeBaseUrl(props.baseUrl)}${path.startsWith('/') ? path : `/${path}`}`)
  addQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${props.token.trim()}`,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`At-Bay API error (${response.status}): ${text || response.statusText}`)
  return data
}

function bodyAction(name: string, displayName: string, description: string, path: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Body', required: true }) },
    async run(context) {
      return atBayRequest(context.auth, path, { method, body: parseObject(context.propsValue.body, 'Body') })
    },
  })
}

const getQuoteAction = createAction({
  name: 'get_quote',
  displayName: 'Get Quote',
  description: 'Get an At-Bay quote or referred quote status by quote identifier.',
  requireAuth: true,
  props: {
    quoteId: Property.ShortText({ displayName: 'Quote ID', required: true }),
  },
  async run(context) {
    const { quoteId } = context.propsValue as { quoteId: string }
    return atBayRequest(context.auth, `/quotes/${pathId(quoteId, 'Quote ID')}`)
  },
})

const updateQuoteAction = createAction({
  name: 'update_quote',
  displayName: 'Update Quote',
  description: 'Update an At-Bay API submission/quote using the documented request body.',
  requireAuth: true,
  props: {
    quoteId: Property.ShortText({ displayName: 'Quote ID', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const { quoteId, body } = context.propsValue as { quoteId: string; body: unknown }
    return atBayRequest(context.auth, `/quotes/${pathId(quoteId, 'Quote ID')}`, { method: 'PATCH', body: parseObject(body, 'Body') })
  },
})

const bindQuoteAction = createAction({
  name: 'bind_quote',
  displayName: 'Bind Quote',
  description: 'Request binding for an At-Bay quote by exact quote identifier.',
  requireAuth: true,
  props: {
    quoteId: Property.ShortText({ displayName: 'Quote ID', required: true }),
    body: Property.Json({ displayName: 'Bind Request Body', required: true }),
  },
  async run(context) {
    const { quoteId, body } = context.propsValue as { quoteId: string; body: unknown }
    return atBayRequest(context.auth, `/quotes/${pathId(quoteId, 'Quote ID')}/bind`, { method: 'POST', body: parseObject(body, 'Bind Request Body') })
  },
})

const getQuoteDocumentAction = createAction({
  name: 'get_quote_document',
  displayName: 'Get Quote Document',
  description: 'Download an explicit At-Bay quote or bind document such as quote_letter, policy_specimen, binder_tria, policy, billing_statement, or loss_runs.',
  requireAuth: true,
  props: {
    documentName: Property.StaticDropdown({
      displayName: 'Document Name',
      required: true,
      options: {
        options: [
          { label: 'Application', value: 'application' },
          { label: 'Quote Letter', value: 'quote_letter' },
          { label: 'Policy Specimen', value: 'policy_specimen' },
          { label: 'Security Report', value: 'security_report' },
          { label: 'Binder and TRIA', value: 'binder_tria' },
          { label: 'Policy', value: 'policy' },
          { label: 'Billing Statement', value: 'billing_statement' },
          { label: 'Loss Runs', value: 'loss_runs' },
        ],
      },
    }),
    quoteId: Property.ShortText({ displayName: 'Quote ID', required: true }),
  },
  async run(context) {
    const { documentName, quoteId } = context.propsValue as { documentName: string; quoteId: string }
    return atBayRequest(context.auth, `/quotes/${pathId(documentName, 'Document Name')}/${pathId(quoteId, 'Quote ID')}`)
  },
})

const quoteStatusChangedTrigger = createTrigger({
  name: 'quote_status_changed',
  displayName: 'Quote Status Changed',
  description: 'Poll one At-Bay quote and emit when the status changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    quoteId: Property.ShortText({ displayName: 'Quote ID', required: true }),
  },
  sampleData: { id: 'quote_123', status: 'quote open' },
  async onEnable(context) {
    await context.store.put(`atbay:${context.propsValue.quoteId}:status`, 'baseline')
  },
  async onDisable(context) {
    await context.store.delete(`atbay:${context.propsValue.quoteId}:status`)
  },
  async run(context) {
    const { quoteId } = context.propsValue as { quoteId: string }
    const result = await atBayRequest(context.auth, `/quotes/${pathId(quoteId, 'Quote ID')}`)
    const status = isObject(result) ? String(result.status ?? result.quote_status ?? '') : ''
    const key = `atbay:${quoteId}:status`
    const previous = await context.store.get(key)
    await context.store.put(key, status || 'unknown')
    return previous && previous !== 'baseline' && previous !== status ? [result] : []
  },
})

export const atBay = createPiece({
  displayName: 'At-Bay',
  description: 'Cyber insurance quote-to-bind-to-renew workflows for At-Bay broker API submissions.',
  logoUrl: 'https://weavz.io/integrations/at-bay.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'At-Bay Bearer Token',
    description: 'Use the At-Bay demo or production JSON Web Token provided for API access.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'Bearer Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    bodyAction('request_quote', 'Request Quote', 'Submit an At-Bay quote request for CYB, TEO, or MPL through the documented policy body.', '/quotes'),
    getQuoteAction,
    updateQuoteAction,
    bindQuoteAction,
    getQuoteDocumentAction,
  ],
  triggers: [quoteStatusChangedTrigger],
})
