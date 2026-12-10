import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type AwellAuth = { environment?: 'sandbox' | 'eu' | 'us' | 'uk'; apiKey: string }
const ENDPOINTS = {
  sandbox: 'https://api.sandbox.awellhealth.com/orchestration/m2m/graphql',
  eu: 'https://api.awellhealth.com/orchestration/m2m/graphql',
  us: 'https://api.us.awellhealth.com/orchestration/m2m/graphql',
  uk: 'https://api.uk.awellhealth.com/orchestration/m2m/graphql',
}

const auth = PieceAuth.CustomAuth({
  displayName: 'Awell API Key',
  description: 'Awell Orchestration M2M API key.',
  required: true,
  props: {
    environment: Property.StaticDropdown({ displayName: 'Environment', required: true, defaultValue: 'sandbox', options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'EU Production', value: 'eu' }, { label: 'US Production', value: 'us' }, { label: 'UK Production', value: 'uk' }] } }),
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
  },
})

function parseVariables(value: unknown): Record<string, unknown> | undefined {
  if (!value || value === '') return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  throw new Error('Variables must be a JSON object.')
}

async function graphql(authInput: unknown, query: string, variables?: Record<string, unknown>, operationName?: string) {
  const value = customAuthProps<AwellAuth>(authInput, 'Awell authentication')
  const response = await fetch(ENDPOINTS[value.environment ?? 'sandbox'], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', apiKey: value.apiKey },
    body: JSON.stringify({ query, variables, operationName }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok || data?.errors) throw new Error(`Awell API error (${response.status}): ${text || response.statusText}`)
  return data
}

const executeGraphql = createAction({
  name: 'execute_graphql_operation',
  displayName: 'Execute GraphQL Operation',
  description: 'Execute an explicit Awell Orchestration GraphQL query or mutation.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'Query or Mutation', required: true }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
    operationName: Property.ShortText({ displayName: 'Operation Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; variables?: unknown; operationName?: string }
    return graphql(context.auth, props.query, parseVariables(props.variables), props.operationName)
  },
})

const startHostedPagesSession = createAction({
  name: 'start_hosted_pages_session',
  displayName: 'Start Hosted Pages Session',
  description: 'Create a Hosted Pages session for a stakeholder with pending activities in an active care flow.',
  requireAuth: true,
  props: {
    pathwayId: Property.ShortText({ displayName: 'Pathway ID', required: true }),
    stakeholderId: Property.ShortText({ displayName: 'Stakeholder ID', required: true }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'ISO 639-1 shortcode, for example en.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return graphql(context.auth, `mutation StartHostedPagesSession($input: StartHostedPagesSessionInput!) {
      startHostedPagesSession(input: $input) { session { id url expiresAt } }
    }`, { input: { pathway_id: props.pathwayId, stakeholder_id: props.stakeholderId, success_url: props.successUrl, cancel_url: props.cancelUrl, language: props.language } })
  },
})

export const awell = createPiece({
  displayName: 'Awell',
  description: 'Awell Orchestration API for patient care-flow automation and hosted activity sessions.',
  auth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/awell.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['weavz'],
  actions: [startHostedPagesSession, executeGraphql],
  triggers: [],
})
