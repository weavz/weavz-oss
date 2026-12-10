import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type OhmdAuth = { environment?: 'sandbox' | 'production'; apiKey: string; apiSecret: string }
type JsonObject = Record<string, unknown>

const HOSTS = {
  sandbox: 'https://0h.md',
  production: 'https://api.ohmd.com',
}

const auth = PieceAuth.CustomAuth({
  displayName: 'OhMD API Key and Secret',
  description: 'OhMD Special Delivery API key and secret.',
  required: true,
  props: {
    environment: Property.StaticDropdown({ displayName: 'Environment', required: true, defaultValue: 'sandbox', options: { options: [{ label: 'Sandbox', value: 'sandbox' }, { label: 'Production', value: 'production' }] } }),
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
  },
})

function parseJson(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  throw new Error(`${label} must be a JSON object.`)
}

async function request(authInput: unknown, path: string, body: JsonObject) {
  const value = customAuthProps<OhmdAuth>(authInput, 'OhMD authentication')
  const response = await fetch(`${HOSTS[value.environment ?? 'sandbox']}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-API-Key': value.apiKey,
      'X-API-Secret': value.apiSecret,
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`OhMD API error (${response.status}): ${text || response.statusText}`)
  return data
}

const dispatchMessage = createAction({
  name: 'dispatch_message',
  displayName: 'Dispatch Message',
  description: 'Send an OhMD Special Delivery message using the documented message dispatch payload.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Dispatch Body', required: true }) },
  async run(context) {
    return request(context.auth, '/api/messageDispatch', parseJson((context.propsValue as { body: unknown }).body, 'Dispatch Body'))
  },
})

const startResponseSolicitation = createAction({
  name: 'start_response_solicitation',
  displayName: 'Start Response Solicitation',
  description: 'Start a scheduled OhMD follow-up workflow, such as a post-appointment SMS sequence.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Workflow Body', required: true }) },
  async run(context) {
    return request(context.auth, '/api/responseSolicitationStart', parseJson((context.propsValue as { body: unknown }).body, 'Workflow Body'))
  },
})

const upsertConsent = createAction({
  name: 'upsert_consent_agreement',
  displayName: 'Upsert Consent Agreement',
  description: 'Create or update an OhMD consent agreement code when the practice manages consent through the API.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Consent Body', required: true }) },
  async run(context) {
    return request(context.auth, '/api/consentAgreementUpsert', parseJson((context.propsValue as { body: unknown }).body, 'Consent Body'))
  },
})

export const ohmd = createPiece({
  displayName: 'OhMD',
  description: 'OhMD Special Delivery patient texting API for HIPAA-aware patient engagement workflows.',
  auth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/ohmd.png',
  categories: [PieceCategory.COMMUNICATION],
  authors: ['weavz'],
  actions: [dispatchMessage, startResponseSolicitation, upsertConsent],
  triggers: [],
})
