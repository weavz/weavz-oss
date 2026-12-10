import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.certifier.io/v1'
const DEFAULT_VERSION = '2022-10-26'

type CertifierAuth = { token: string; version?: string }

const credentialProps = {
  groupId: Property.ShortText({ displayName: 'Group ID', description: 'Credential template/group ID.', required: true }),
  recipient: Property.Json({ displayName: 'Recipient', description: 'Object such as {"name":"Jane Doe","email":"jane@example.com"}.', required: true }),
  issueDate: Property.ShortText({ displayName: 'Issue Date', description: 'YYYY-MM-DD.', required: false }),
  expiryDate: Property.ShortText({ displayName: 'Expiry Date', description: 'YYYY-MM-DD.', required: false }),
  customAttributes: Property.Json({ displayName: 'Custom Attributes', required: false }),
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

async function certifierRequest(auth: CertifierAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'Certifier-Version': auth.version || DEFAULT_VERSION,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Certifier API error (${response.status}): ${text}`)
  return data
}

function credentialBody(props: Record<string, unknown>) {
  const body: Record<string, unknown> = { groupId: props.groupId, recipient: jsonObject(props.recipient, 'Recipient') }
  if (props.issueDate) body.issueDate = props.issueDate
  if (props.expiryDate) body.expiryDate = props.expiryDate
  if (props.customAttributes) body.customAttributes = jsonObject(props.customAttributes, 'Custom Attributes')
  return body
}

const listCredentialsAction = createAction({
  name: 'list_credentials',
  displayName: 'List Credentials',
  description: 'List Certifier credentials with cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { cursor, limit } = context.propsValue as { cursor?: string; limit?: number }
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    if (limit) params.set('limit', String(limit))
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credentials${params.toString() ? `?${params}` : ''}`)
  },
})

const getCredentialAction = createAction({
  name: 'get_credential',
  displayName: 'Get Credential',
  description: 'Get a single Certifier credential by ID.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }) },
  async run(context) {
    const { credentialId } = context.propsValue as { credentialId: string }
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credentials/${credentialId}`)
  },
})

const searchCredentialsAction = createAction({
  name: 'search_credentials',
  displayName: 'Search Credentials',
  description: 'Search Certifier credentials with a structured search body.',
  requireAuth: true,
  props: { search: Property.Json({ displayName: 'Search Body', required: true }) },
  async run(context) {
    const { search } = context.propsValue as { search: unknown }
    return certifierRequest(context.auth as unknown as CertifierAuth, '/credentials/search', 'POST', jsonObject(search, 'Search Body'))
  },
})

const createCredentialAction = createAction({
  name: 'create_credential',
  displayName: 'Create Credential',
  description: 'Create a draft Certifier credential.',
  requireAuth: true,
  props: credentialProps,
  async run(context) {
    return certifierRequest(context.auth as unknown as CertifierAuth, '/credentials', 'POST', credentialBody(context.propsValue as Record<string, unknown>))
  },
})

const createIssueSendCredentialAction = createAction({
  name: 'create_issue_send_credential',
  displayName: 'Create, Issue, and Send Credential',
  description: 'Create a Certifier credential, issue it, and email it to the recipient.',
  requireAuth: true,
  props: credentialProps,
  async run(context) {
    return certifierRequest(context.auth as unknown as CertifierAuth, '/credentials/create-issue-send', 'POST', credentialBody(context.propsValue as Record<string, unknown>))
  },
})

const issueCredentialAction = createAction({
  name: 'issue_credential',
  displayName: 'Issue Credential',
  description: 'Issue a draft Certifier credential.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }) },
  async run(context) {
    const { credentialId } = context.propsValue as { credentialId: string }
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credentials/${credentialId}/issue`, 'POST')
  },
})

const sendCredentialAction = createAction({
  name: 'send_credential',
  displayName: 'Send Credential',
  description: 'Email an issued Certifier credential to the recipient.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }) },
  async run(context) {
    const { credentialId } = context.propsValue as { credentialId: string }
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credentials/${credentialId}/send`, 'POST', { deliveryMethod: 'email' })
  },
})

const updateCredentialAction = createAction({
  name: 'update_credential',
  displayName: 'Update Credential',
  description: 'Patch a Certifier credential.',
  requireAuth: true,
  props: {
    credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const { credentialId, fields } = context.propsValue as { credentialId: string; fields: unknown }
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credentials/${credentialId}`, 'PATCH', jsonObject(fields, 'Fields'))
  },
})

const deleteCredentialAction = createAction({
  name: 'delete_credential',
  displayName: 'Delete Credential',
  description: 'Delete a Certifier credential.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }) },
  async run(context) {
    const { credentialId } = context.propsValue as { credentialId: string }
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credentials/${credentialId}`, 'DELETE')
  },
})

const listCredentialTemplatesAction = createAction({
  name: 'list_credential_templates',
  displayName: 'List Credential Templates',
  description: 'List Certifier credential templates.',
  requireAuth: true,
  props: { cursor: Property.ShortText({ displayName: 'Cursor', required: false }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }) },
  async run(context) {
    const { cursor, limit } = context.propsValue as { cursor?: string; limit?: number }
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    if (limit) params.set('limit', String(limit))
    return certifierRequest(context.auth as unknown as CertifierAuth, `/credential-templates${params.toString() ? `?${params}` : ''}`)
  },
})

const credentialWebhookTrigger = createTrigger({
  name: 'credential_webhook_event',
  displayName: 'Credential Webhook Event',
  description: 'Receive Certifier credential webhook events. Configure the webhook URL in Certifier; this trigger does not verify signatures because raw request bodies are not exposed.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      options: { options: [
        { label: 'Any', value: '' },
        { label: 'Credential Created', value: 'credential.created' },
        { label: 'Credential Updated', value: 'credential.updated' },
        { label: 'Credential Deleted', value: 'credential.deleted' },
        { label: 'Credential Issued', value: 'credential.issued' },
      ] },
    }),
  },
  sampleData: { id: '01jmyw7nvtk2372kwn572mwfq7', type: 'credential.created', createdAt: '2025-02-25T15:39:59.680Z', data: { resource: { id: '01jmyw4zyyrtyntqcevy2zmbnf', type: 'credential' } } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const { eventType } = context.propsValue as { eventType?: string }
    const body = context.payload.body as Record<string, unknown>
    if (eventType && body?.type !== eventType) return []
    return [body]
  },
})

export const certifier = createPiece({
  displayName: 'Certifier',
  description: 'Digital credential and certificate issuing platform',
  logoUrl: 'https://weavz.io/integrations/certifier.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Certifier API access token and version header.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      version: Property.ShortText({ displayName: 'Certifier Version', description: `Defaults to ${DEFAULT_VERSION}.`, required: false, defaultValue: DEFAULT_VERSION }),
    },
  }),
  actions: [listCredentialsAction, getCredentialAction, searchCredentialsAction, createCredentialAction, createIssueSendCredentialAction, issueCredentialAction, sendCredentialAction, updateCredentialAction, deleteCredentialAction, listCredentialTemplatesAction],
  triggers: [credentialWebhookTrigger],
})
