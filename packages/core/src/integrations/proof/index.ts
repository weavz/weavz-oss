import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret, oauthAccessToken } from '../auth-helpers'

type ProofAuth = {
  apiKey: string
  environment?: 'production' | 'fairfax'
}

type JsonObject = Record<string, unknown>

const proofOAuth = PieceAuth.OAuth2({
  displayName: 'Proof OAuth2 Client Credentials',
  description: 'Connect Proof through an OAuth2 client-credentials app configured in Weavz.',
  required: true,
  authUrl: 'https://api.proof.com',
  tokenUrl: 'https://api.proof.com/oauth/v2/token',
  scope: [],
})
;(proofOAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(proofOAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

const proofApiKeyAuth = PieceAuth.CustomAuth({
  displayName: 'Proof API Key',
  description: 'Use a Proof production or Fairfax API key.',
  required: true,
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: true,
      defaultValue: 'production',
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Fairfax Test', value: 'fairfax' },
        ],
      },
    }),
  },
})

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function proofOAuthAccessToken(auth: unknown): string | null {
  const hasDirectToken = isRecord(auth) && typeof auth.access_token === 'string' && auth.access_token.trim()
  const hasNestedToken = isRecord(auth) && isRecord(auth.props) && typeof auth.props.access_token === 'string' && auth.props.access_token.trim()
  if (!hasDirectToken && !hasNestedToken) return null
  return oauthAccessToken(auth, 'Proof OAuth access token')
}

function proofApiKeyCredentials(auth: unknown): ProofAuth {
  const props = customAuthPropsWithLegacySecret<ProofAuth>(
    auth,
    apiKey => ({ apiKey }),
    'Proof API key',
  )
  const apiKey = props.apiKey?.trim()
  if (!apiKey) throw new Error('Proof API key is required.')
  return { apiKey, environment: props.environment === 'fairfax' ? 'fairfax' : 'production' }
}

function proofBaseUrl(auth: unknown) {
  if (proofOAuthAccessToken(auth)) return 'https://api.proof.com'
  return proofApiKeyCredentials(auth).environment === 'fairfax'
    ? 'https://api.fairfax.proof.com'
    : 'https://api.proof.com'
}

function proofHeaders(auth: unknown): Record<string, string> {
  const accessToken = proofOAuthAccessToken(auth)
  if (accessToken) {
    return {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    }
  }
  return {
    ApiKey: proofApiKeyCredentials(auth).apiKey,
    'Content-Type': 'application/json',
  }
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function proofRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${proofBaseUrl(auth)}${path}`, {
    method,
    headers: proofHeaders(auth),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Proof API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create a Proof notarization, eSign, or real-estate transaction with the official transaction payload.',
  requireAuth: true,
  props: {
    body: Property.Json({
      displayName: 'Transaction Body',
      description: 'Proof transaction payload, including signers, documents, requirements, draft, or real-estate fields.',
      required: true,
    }),
  },
  async run(context) {
    const { body } = context.propsValue as { body: JsonObject }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Transaction Body must be a JSON object.')
    return proofRequest(context.auth, '/transactions', 'POST', body)
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Retrieve a Proof transaction, including current status and completed document links when available.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const { transactionId } = context.propsValue as { transactionId: string }
    return proofRequest(context.auth, `/transactions/${encodeURIComponent(transactionId)}`)
  },
})

const updateTransactionAction = createAction({
  name: 'update_transaction',
  displayName: 'Update Transaction',
  description: 'Update a draft or eligible Proof transaction using the official transaction update payload.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    body: Property.Json({ displayName: 'Update Body', description: 'Proof transaction update payload.', required: true }),
  },
  async run(context) {
    const { transactionId, body } = context.propsValue as { transactionId: string; body: JsonObject }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Update Body must be a JSON object.')
    return proofRequest(context.auth, `/transactions/${encodeURIComponent(transactionId)}`, 'PATCH', body)
  },
})

const addDocumentAction = createAction({
  name: 'add_document',
  displayName: 'Add Document',
  description: 'Add a document resource to a Proof draft transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    resource: Property.ShortText({ displayName: 'Document URL', description: 'Public or pre-signed URL to the document resource.', required: true }),
    requirement: Property.StaticDropdown({
      displayName: 'Requirement',
      required: false,
      options: {
        options: [
          { label: 'Notarization', value: 'notarization' },
          { label: 'eSign', value: 'esign' },
          { label: 'Identity Verification', value: 'identity_verification' },
        ],
      },
    }),
    extraFields: Property.Json({ displayName: 'Extra Document Fields', required: false }),
  },
  async run(context) {
    const { transactionId, resource, requirement, extraFields } = context.propsValue as {
      transactionId: string
      resource: string
      requirement?: string
      extraFields?: JsonObject
    }
    return proofRequest(context.auth, `/transactions/${encodeURIComponent(transactionId)}/documents`, 'POST', {
      ...(extraFields || {}),
      resource,
      ...(requirement ? { requirement } : {}),
    })
  },
})

const cancelTransactionAction = createAction({
  name: 'cancel_transaction',
  displayName: 'Cancel Transaction',
  description: 'Cancel an eligible Proof transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    reason: Property.LongText({ displayName: 'Cancellation Reason', required: false }),
  },
  async run(context) {
    const { transactionId, reason } = context.propsValue as { transactionId: string; reason?: string }
    return proofRequest(context.auth, `/transactions/${encodeURIComponent(transactionId)}`, 'PATCH', {
      action: 'cancel',
      ...(reason ? { reason } : {}),
    })
  },
})

const proofWebhookTrigger = createTrigger({
  name: 'transaction_event',
  displayName: 'Transaction Event',
  description: 'Receive Proof webhook payloads for transaction state changes. Fetch the transaction before acting on sensitive changes.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    setupNote: Property.MarkDown({
      value: 'Configure this trigger URL in Proof Webhooks V2 settings. This trigger receives the webhook body but does not verify signatures.',
    }),
  },
  sampleData: {
    event: 'transaction.completed',
    transaction_id: 'ot_xxxxxxx',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const proof = createPiece({
  displayName: 'Proof',
  description: 'Automate Proof identity verification, eSign, and notarization transaction workflows.',
  logoUrl: 'https://weavz.io/integrations/proof.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: [proofOAuth, proofApiKeyAuth],
  actions: [createTransactionAction, getTransactionAction, updateTransactionAction, addDocumentAction, cancelTransactionAction],
  triggers: [proofWebhookTrigger],
})
