import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type GraphyAuth = { mid: string; key: string; baseUrl?: string }

const assignProps = {
  email: Property.ShortText({ displayName: 'Learner Email', required: true }),
  productId: Property.ShortText({ displayName: 'Product ID', required: true }),
  additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
}

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function graphyUrl(auth: GraphyAuth, path: string, query: Record<string, unknown> = {}) {
  const url = new URL(`${normalizePublicHttpsServiceUrl(auth.baseUrl, 'Graphy API Base URL', 'https://api.ongraphy.com')}${path}`)
  url.searchParams.set('mid', auth.mid)
  url.searchParams.set('key', auth.key)
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function graphyRequest(auth: GraphyAuth, path: string, method = 'GET', query: Record<string, unknown> = {}, body?: Record<string, unknown>) {
  const response = await fetch(graphyUrl(auth, path, query), {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Graphy API error (${response.status}): ${text}`)
  return data
}

function listProps() {
  return {
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
  }
}

const listLearnersAction = createAction({
  name: 'list_learners',
  displayName: 'List Learners',
  description: 'List Graphy learners with narrow pagination and optional search.',
  requireAuth: true,
  props: { ...listProps(), courseInfo: Property.Checkbox({ displayName: 'Include Course Info', required: false }) },
  async run(context) {
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v2/learners', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const getLearnerAction = createAction({
  name: 'get_learner',
  displayName: 'Get Learner',
  description: 'Get a Graphy learner by ID.',
  requireAuth: true,
  props: { learnerId: Property.ShortText({ displayName: 'Learner ID', required: true }), courseInfo: Property.Checkbox({ displayName: 'Include Course Info', required: false }) },
  async run(context) {
    const { learnerId, courseInfo } = context.propsValue as { learnerId: string; courseInfo?: boolean }
    return graphyRequest(context.auth as unknown as GraphyAuth, `/public/v2/learners/${learnerId}`, 'GET', { courseInfo })
  },
})

const createLearnerAction = createAction({
  name: 'create_learner',
  displayName: 'Create Learner',
  description: 'Create a learner in Graphy.',
  requireAuth: true,
  props: { email: Property.ShortText({ displayName: 'Email', required: true }), name: Property.ShortText({ displayName: 'Name', required: true }), mobile: Property.ShortText({ displayName: 'Mobile', required: false }), additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }) },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/learners', 'POST', {}, { email: props.email, name: props.name, mobile: props.mobile, ...jsonObject(props.additionalFields, 'Additional Fields') })
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Graphy courses, packages, and products.',
  requireAuth: true,
  props: listProps(),
  async run(context) {
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/products', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const getProductAction = createAction({
  name: 'get_product',
  displayName: 'Get Product',
  description: 'Get a Graphy product by ID.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return graphyRequest(context.auth as unknown as GraphyAuth, `/public/v1/products/${productId}`)
  },
})

const deleteProductAction = createAction({
  name: 'delete_product',
  displayName: 'Delete Product',
  description: 'Delete a Graphy product.',
  requireAuth: true,
  props: { productId: Property.ShortText({ displayName: 'Product ID', required: true }) },
  async run(context) {
    const { productId } = context.propsValue as { productId: string }
    return graphyRequest(context.auth as unknown as GraphyAuth, `/public/v1/products/${productId}/delete`, 'POST')
  },
})

const assignProductAction = createAction({
  name: 'assign_product',
  displayName: 'Assign Product',
  description: 'Enroll or assign a learner to a Graphy course or package.',
  requireAuth: true,
  props: assignProps,
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/assign', 'POST', {}, { email: props.email, productId: props.productId, ...jsonObject(props.additionalFields, 'Additional Fields') })
  },
})

const unassignProductAction = createAction({
  name: 'unassign_product',
  displayName: 'Unassign Product',
  description: 'Unenroll or unassign a learner from a Graphy course or package.',
  requireAuth: true,
  props: assignProps,
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/unassign', 'POST', {}, { email: props.email, productId: props.productId, ...jsonObject(props.additionalFields, 'Additional Fields') })
  },
})

const getLearnerUsageAction = createAction({
  name: 'get_learner_usage',
  displayName: 'Get Learner Usage',
  description: 'Get usage for one learner and product/date.',
  requireAuth: true,
  props: { learnerId: Property.ShortText({ displayName: 'Learner ID', required: true }), productId: Property.ShortText({ displayName: 'Product ID', required: true }), date: Property.ShortText({ displayName: 'Date', required: false }) },
  async run(context) {
    const { learnerId, productId, date } = context.propsValue as { learnerId: string; productId: string; date?: string }
    return graphyRequest(context.auth as unknown as GraphyAuth, `/public/v1/learners/${learnerId}/usage`, 'GET', { productId, date })
  },
})

const getCourseProgressReportsAction = createAction({
  name: 'get_course_progress_reports',
  displayName: 'Get Course Progress Reports',
  description: 'Get Graphy course progress reports for product IDs.',
  requireAuth: true,
  props: { ...listProps(), productIds: Property.ShortText({ displayName: 'Product IDs', description: 'Comma-separated product IDs.', required: true }) },
  async run(context) {
    return graphyRequest(context.auth as unknown as GraphyAuth, '/t/api/public/v3/products/courseprogressreports', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const getQuizReportsAction = createAction({
  name: 'get_quiz_reports',
  displayName: 'Get Quiz Reports',
  description: 'Get Graphy quiz reports for a date.',
  requireAuth: true,
  props: { skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), date: Property.ShortText({ displayName: 'Date', required: false }) },
  async run(context) {
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/quizzes/test/reports', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Graphy transactions with date and status filters.',
  requireAuth: true,
  props: { skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), startDate: Property.ShortText({ displayName: 'Start Date', required: false }), endDate: Property.ShortText({ displayName: 'End Date', required: false }), status: Property.ShortText({ displayName: 'Status', required: false }), channel: Property.ShortText({ displayName: 'Channel', required: false }), type: Property.ShortText({ displayName: 'Type', required: false }) },
  async run(context) {
    return graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/transactions', 'GET', context.propsValue as Record<string, unknown>)
  },
})

const newTransactionTrigger = createTrigger({
  name: 'new_transaction',
  displayName: 'New Transaction',
  description: 'Poll for new Graphy transactions. The first run stores a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }), status: Property.ShortText({ displayName: 'Status', required: false }) },
  sampleData: { id: 'txn_123', email: 'student@example.com', productId: 'course_123', status: 'paid' },
  async onEnable(context) {
    const { limit, status } = context.propsValue as { limit?: number; status?: string }
    const result = await graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/transactions', 'GET', { skip: 0, limit: limit ?? 20, status }) as any
    const first = Array.isArray(result?.data) ? result.data[0] : Array.isArray(result?.transactions) ? result.transactions[0] : undefined
    if (first?.id) await context.store.put('lastTransactionId', first.id)
  },
  async onDisable(context) { await context.store.delete('lastTransactionId') },
  async run(context) {
    const { limit, status } = context.propsValue as { limit?: number; status?: string }
    const result = await graphyRequest(context.auth as unknown as GraphyAuth, '/public/v1/transactions', 'GET', { skip: 0, limit: limit ?? 20, status }) as any
    const transactions = Array.isArray(result?.data) ? result.data : Array.isArray(result?.transactions) ? result.transactions : []
    if (!transactions.length) return []
    const lastTransactionId = await context.store.get<string>('lastTransactionId')
    await context.store.put('lastTransactionId', transactions[0].id)
    if (!lastTransactionId) return []
    const index = transactions.findIndex((transaction: any) => String(transaction.id) === String(lastTransactionId))
    return (index === -1 ? transactions : transactions.slice(0, index)).reverse()
  },
})

export const graphy = createPiece({
  displayName: 'Graphy',
  description: 'Creator learning platform API for learners, products, assignments, progress, and transactions',
  logoUrl: 'https://weavz.io/integrations/graphy.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Graphy merchant ID and API key query authentication.',
    required: true,
    props: {
      mid: Property.ShortText({ displayName: 'Merchant ID', required: true }),
      key: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Base URL', required: false, defaultValue: 'https://api.ongraphy.com' }),
    },
  }),
  actions: [listLearnersAction, getLearnerAction, createLearnerAction, listProductsAction, getProductAction, deleteProductAction, assignProductAction, unassignProductAction, getLearnerUsageAction, getCourseProgressReportsAction, getQuizReportsAction, listTransactionsAction],
  triggers: [newTransactionTrigger],
})
