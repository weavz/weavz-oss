import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://open.semble.io/graphql'

async function graphql(token: string, query: string, variables?: Record<string, unknown>) {
  const response = await fetch(BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-token': token.trim() },
    body: JSON.stringify({ query, variables }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok || data?.errors) throw new Error(`Semble API error (${response.status}): ${text || response.statusText}`)
  return data
}

const searchPatients = createAction({
  name: 'search_patients',
  displayName: 'Search Patient Summaries',
  description: 'Search Semble patients by built-in criteria and return a minimal patient summary.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', description: 'Name, email, date of birth, or other Semble-supported search text.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as { search: string; page?: number; pageSize?: number }
    return graphql(context.auth as unknown as string, `query findPatients($search: String, $pagination: Pagination) {
      patients(search: $search, pagination: $pagination) {
        data { id firstName lastName dob email updatedAt }
        pageInfo { page pageSize hasMore }
      }
    }`, { search: props.search, pagination: { page: props.page ?? 1, pageSize: Math.min(100, Math.max(1, Number(props.pageSize ?? 10))) } })
  },
})

const listUpdatedPatientEmails = createAction({
  name: 'list_updated_patient_emails',
  displayName: 'List Updated Patient Emails',
  description: 'Fetch patient IDs, emails, and update timestamps changed within a specific window for engagement syncs.',
  requireAuth: true,
  props: {
    updatedStart: Property.ShortText({ displayName: 'Updated Start', description: 'ISO timestamp.', required: true }),
    updatedEnd: Property.ShortText({ displayName: 'Updated End', description: 'ISO timestamp.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { updatedStart: string; updatedEnd: string; page?: number; pageSize?: number }
    return graphql(context.auth as unknown as string, `query patients($pagination: Pagination, $options: QueryOptions) {
      patients(pagination: $pagination, options: $options) { data { id email updatedAt } pageInfo { page pageSize hasMore } }
    }`, {
      pagination: { page: props.page ?? 1, pageSize: Math.min(100, Math.max(1, Number(props.pageSize ?? 100))) },
      options: { updatedAt: { start: props.updatedStart, end: props.updatedEnd } },
    })
  },
})

const createIntegrationToken = createAction({
  name: 'create_integration_token',
  displayName: 'Create Integration Token',
  description: 'Create a one-week Semble questionnaire integration token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return graphql(context.auth as unknown as string, 'mutation { createIntegrationToken { id } }')
  },
})

const getIntegrationToken = createAction({
  name: 'get_integration_token',
  displayName: 'Get Integration Token',
  description: 'Retrieve the current Semble questionnaire integration token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return graphql(context.auth as unknown as string, 'query { integrationToken { id } }')
  },
})

export const semble = createPiece({
  displayName: 'Semble',
  description: 'Semble GraphQL Public API for patient search and questionnaire integration tokens.',
  auth: PieceAuth.SecretText({ displayName: 'API Token', description: 'Semble x-token API token.', required: true }),
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/semble.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['weavz'],
  actions: [searchPatients, listUpdatedPatientEmails, createIntegrationToken, getIntegrationToken],
  triggers: [],
})
