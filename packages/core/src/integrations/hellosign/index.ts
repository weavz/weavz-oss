import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.hellosign.com/v3'

async function hellosignRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const credentials = btoa(`${apiKey}:`)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`HelloSign API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendSignatureRequestAction = createAction({
  name: 'send_signature_request',
  displayName: 'Send Signature Request',
  description: 'Create and send a new signature request via HelloSign',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', description: 'Email subject line', required: false }),
    message: Property.LongText({ displayName: 'Message', description: 'Message for signers', required: false }),
    signerEmail: Property.ShortText({ displayName: 'Signer Email', required: true }),
    signerName: Property.ShortText({ displayName: 'Signer Name', required: true }),
    fileUrl: Property.ShortText({ displayName: 'File URL', description: 'URL of the document to sign', required: true }),
    testMode: Property.Checkbox({ displayName: 'Test Mode', description: 'Send in test mode (no charges)', required: false, defaultValue: false }),
  },
  async run(context) {
    const { title, subject, message, signerEmail, signerName, fileUrl, testMode } = context.propsValue as unknown as {
      title: string; subject?: string; message?: string; signerEmail: string; signerName: string; fileUrl: string; testMode?: boolean
    }
    return hellosignRequest(context.auth as unknown as string, '/signature_request/send', 'POST', {
      title,
      ...(subject && { subject }),
      ...(message && { message }),
      signers: [{ email_address: signerEmail, name: signerName }],
      file_urls: [fileUrl],
      test_mode: testMode ? 1 : 0,
    })
  },
})

const getSignatureRequestAction = createAction({
  name: 'get_signature_request',
  displayName: 'Get Signature Request',
  description: 'Get details of a specific signature request',
  requireAuth: true,
  props: {
    signatureRequestId: Property.ShortText({ displayName: 'Signature Request ID', required: true }),
  },
  async run(context) {
    const { signatureRequestId } = context.propsValue as unknown as { signatureRequestId: string }
    return hellosignRequest(context.auth as unknown as string, `/signature_request/${signatureRequestId}`)
  },
})

const listSignatureRequestsAction = createAction({
  name: 'list_signature_requests',
  displayName: 'List Signature Requests',
  description: 'List all signature requests in your account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search by title or signer email', required: false }),
  },
  async run(context) {
    const { page, pageSize, query } = context.propsValue as unknown as { page?: number; pageSize?: number; query?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('page_size', String(pageSize ?? 20))
    if (query) params.set('query', query)
    return hellosignRequest(context.auth as unknown as string, `/signature_request/list?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the HelloSign API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return hellosignRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const signatureCompletedTrigger = createTrigger({
  name: 'signature_completed',
  displayName: 'Signature Completed',
  description: 'Triggers when a signature request is completed by all parties',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: {
      event_type: 'signature_request_all_signed',
      event_time: '2025-01-15T10:00:00Z',
      event_metadata: {
        related_signature_id: 'sig_abc123',
      },
    },
    signature_request: {
      signature_request_id: 'sr_abc123',
      title: 'Contract Agreement',
      is_complete: true,
    },
  },
  async onEnable(context) {
    const result = await hellosignRequest(context.auth as unknown as string, '/api_app', 'POST', {
      name: 'Weavz Webhook',
      callback_url: context.webhookUrl,
      domains: ['weavz.io'],
    })
    const appData = result as { api_app?: { client_id?: string } }
    await context.store.put('apiAppClientId', appData.api_app?.client_id ?? '')
  },
  async onDisable(context) {
    const clientId = (await context.store.get('apiAppClientId')) as string | null
    if (clientId) {
      await hellosignRequest(context.auth as unknown as string, `/api_app/${clientId}`, 'DELETE')
    }
  },
  async run(context) {
    return [context.payload.body as Record<string, unknown>]
  },
})

export const hellosign = createPiece({
  displayName: 'HelloSign',
  description: 'Electronic signature platform for sending and managing document signing requests',
  logoUrl: 'https://weavz.io/integrations/hellosign.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your HelloSign API key (used with Basic auth)',
    required: true,
  }),
  actions: [sendSignatureRequestAction, getSignatureRequestAction, listSignatureRequestsAction, customApiCallAction],
  triggers: [signatureCompletedTrigger],
})
