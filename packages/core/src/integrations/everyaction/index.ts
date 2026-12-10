import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.securevan.com/v4'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function everyActionRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${secretTextValue(auth, 'EveryAction API key')}`,
      ...(options.method && options.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`EveryAction API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function bodyAction(name: string, displayName: string, path: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { body: Property.Json({ displayName: 'Request Body', required: true }) },
    async run(context) {
      const props = context.propsValue as { body: JsonObject }
      return everyActionRequest(context.auth, path, { method, body: props.body })
    },
  })
}

const introspectAction = createAction({
  name: 'introspect_api_key',
  displayName: 'Introspect API Key',
  description: 'Return the EveryAction API key context available to the connection.',
  requireAuth: true,
  props: {},
  async run(context) {
    return everyActionRequest(context.auth, '/apiKeys')
  },
})
const findPersonAction = bodyAction('find_person', 'Find Person', '/people/find', 'POST', 'Find a person using an EveryAction match candidate.')
const createContributionPaymentAction = bodyAction('create_contribution_payment', 'Create Contribution Payment', '/contributions/payments', 'POST', 'Record and process a contribution payment.')
const createRecurringCommitmentAction = bodyAction('create_recurring_commitment', 'Create Recurring Commitment', '/commitments/recurringPayments', 'POST', 'Create a recurring commitment and process or initiate the first contribution.')
const createEventAction = bodyAction('create_event', 'Create Event', '/events', 'POST', 'Create an EveryAction event.')
const createSurveyQuestionAction = bodyAction('create_survey_question', 'Create Survey Question', '/surveyQuestions', 'POST', 'Create a survey question in the current context.')
const createBulkImportJobAction = bodyAction('create_bulk_import_job', 'Create Bulk Import Job', '/bulkImportJobs', 'POST', 'Start a bulk import job for contacts, contributions, activist codes, or supported resources.')

const recentContributionsAction = createAction({
  name: 'recent_contributions',
  displayName: 'Recent Contributions',
  description: 'Retrieve recent EveryAction contributions for a VAN ID.',
  requireAuth: true,
  props: {
    vanId: Property.Number({ displayName: 'VAN ID', required: true }),
    dateChangedFrom: Property.ShortText({ displayName: 'Date Changed From', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { vanId: number; dateChangedFrom?: string }
    return everyActionRequest(context.auth, '/contributions/recentContributions', { query: props as unknown as JsonObject })
  },
})
const recentDisbursementsAction = createAction({
  name: 'recent_disbursements',
  displayName: 'Recent Disbursements',
  description: 'Retrieve recent EveryAction disbursements for a VAN ID.',
  requireAuth: true,
  props: {
    vanId: Property.Number({ displayName: 'VAN ID', required: true }),
    dateChangedFrom: Property.ShortText({ displayName: 'Date Changed From', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { vanId: number; dateChangedFrom?: string }
    return everyActionRequest(context.auth, '/disbursements/recentDisbursements', { query: props as unknown as JsonObject })
  },
})
const getActivistCodeAction = createAction({
  name: 'get_activist_code',
  displayName: 'Get Activist Code',
  description: 'Retrieve a specific activist code.',
  requireAuth: true,
  props: { activistCodeId: Property.Number({ displayName: 'Activist Code ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { activistCodeId: number }
    return everyActionRequest(context.auth, `/activistCodes/${props.activistCodeId}`)
  },
})

export const everyAction = createPiece({
  displayName: 'EveryAction',
  description: 'Bonterra EveryAction CRM and fundraising API for people matching, contributions, recurring commitments, events, and bulk imports.',
  logoUrl: 'https://weavz.io/integrations/everyaction.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'EveryAction API Key',
    description: 'EveryAction API key, including the required database mode suffix when applicable.',
    required: true,
  }),
  actions: [
    introspectAction,
    findPersonAction,
    createContributionPaymentAction,
    createRecurringCommitmentAction,
    recentContributionsAction,
    recentDisbursementsAction,
    createEventAction,
    createSurveyQuestionAction,
    createBulkImportJobAction,
    getActivistCodeAction,
  ],
  triggers: [],
})
