import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.storecove.com/api/v2'

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function storecoveRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  const apiKey = secretTextValue(auth, 'Storecove API key')
  const response = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Storecove API error (${response.status}): ${text || response.statusText}`)
  return data
}

const discoverReceivesAction = createAction({
  name: 'discover_receives',
  displayName: 'Discover Receiver',
  description: 'Check whether a participant identifier can receive documents through Storecove supported exchange networks.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Discovery Body', description: 'Official Storecove /discovery/receives request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonObject }
    return storecoveRequest(context.auth, '/discovery/receives', { method: 'POST', body: props.body })
  },
})

const listLegalEntitiesAction = createAction({
  name: 'list_legal_entities',
  displayName: 'List Legal Entities',
  description: 'List Storecove legal entities.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return storecoveRequest(context.auth, `/legal_entities${query({ page: props.page, per_page: props.perPage })}`)
  },
})

const createLegalEntityAction = createAction({
  name: 'create_legal_entity',
  displayName: 'Create Legal Entity',
  description: 'Create a sender/receiver legal entity in Storecove.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Legal Entity Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonObject }
    return storecoveRequest(context.auth, '/legal_entities', { method: 'POST', body: props.body })
  },
})

const getLegalEntityAction = createAction({
  name: 'get_legal_entity',
  displayName: 'Get Legal Entity',
  description: 'Retrieve a Storecove legal entity.',
  requireAuth: true,
  props: {
    legalEntityId: Property.ShortText({ displayName: 'Legal Entity ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { legalEntityId: string }
    return storecoveRequest(context.auth, `/legal_entities/${encodeURIComponent(props.legalEntityId)}`)
  },
})

const createDocumentSubmissionAction = createAction({
  name: 'create_document_submission',
  displayName: 'Create Document Submission',
  description: 'Submit an e-invoice or other supported document through Storecove.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Document Submission Body', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Submission', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonObject; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Submission must be checked before creating a document submission.')
    return storecoveRequest(context.auth, '/document_submissions', { method: 'POST', body: props.body })
  },
})

const getDocumentSubmissionAction = createAction({
  name: 'get_document_submission',
  displayName: 'Get Document Submission',
  description: 'Retrieve a Storecove document submission.',
  requireAuth: true,
  props: {
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { submissionId: string }
    return storecoveRequest(context.auth, `/document_submissions/${encodeURIComponent(props.submissionId)}`)
  },
})

const getDocumentEvidenceAction = createAction({
  name: 'get_document_submission_evidence',
  displayName: 'Get Document Submission Evidence',
  description: 'Retrieve sending evidence for a Storecove document submission.',
  requireAuth: true,
  props: {
    submissionId: Property.ShortText({ displayName: 'Submission ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { submissionId: string }
    return storecoveRequest(context.auth, `/document_submissions/${encodeURIComponent(props.submissionId)}/evidence`)
  },
})

const listReceivedDocumentsAction = createAction({
  name: 'list_received_documents',
  displayName: 'List Received Documents',
  description: 'List documents received by Storecove legal entities.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return storecoveRequest(context.auth, `/received_documents${query({ page: props.page, per_page: props.perPage })}`)
  },
})

const createWebhookInstanceAction = createAction({
  name: 'create_webhook_instance',
  displayName: 'Create Webhook Instance',
  description: 'Create a Storecove webhook instance for document and delivery events.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Webhook Instance Body', description: 'Official Storecove webhook_instances payload.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonObject }
    return storecoveRequest(context.auth, '/webhook_instances', { method: 'POST', body: props.body })
  },
})

const deleteWebhookInstanceAction = createAction({
  name: 'delete_webhook_instance',
  displayName: 'Delete Webhook Instance',
  description: 'Delete a Storecove webhook instance.',
  requireAuth: true,
  props: {
    webhookInstanceId: Property.ShortText({ displayName: 'Webhook Instance ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { webhookInstanceId: string; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Delete must be checked before deleting a webhook instance.')
    return storecoveRequest(context.auth, `/webhook_instances/${encodeURIComponent(props.webhookInstanceId)}`, { method: 'DELETE' })
  },
})

export const storecove = createPiece({
  displayName: 'Storecove',
  description: 'Peppol and e-invoicing API operations for legal entities, discovery, document submissions, received documents, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/storecove.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Storecove V2 API key sent as Authorization: Bearer.',
    required: true,
  }),
  actions: [
    discoverReceivesAction,
    listLegalEntitiesAction,
    createLegalEntityAction,
    getLegalEntityAction,
    createDocumentSubmissionAction,
    getDocumentSubmissionAction,
    getDocumentEvidenceAction,
    listReceivedDocumentsAction,
    createWebhookInstanceAction,
    deleteWebhookInstanceAction,
  ],
  triggers: [],
})
