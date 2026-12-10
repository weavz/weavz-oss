import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type VeriffAuth = { apiKey: string; sharedSecret: string; apiUrl: string }

function getAuth(context: { auth: unknown }): VeriffAuth {
  const auth = customAuthProps<VeriffAuth>(context.auth, 'Veriff authentication')
  if (!auth.apiKey || !auth.sharedSecret || !auth.apiUrl) throw new Error('Veriff API key, shared secret, and API URL are required.')
  return { ...auth, apiUrl: normalizePublicHttpsServiceUrl(auth.apiUrl, 'Veriff API URL') }
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))))
}

async function veriffRequest(auth: VeriffAuth, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const payload = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const response = await fetch(`${auth.apiUrl}${path}`, {
    method,
    headers: {
      'X-AUTH-CLIENT': auth.apiKey,
      'X-HMAC-SIGNATURE': await hmacHex(auth.sharedSecret, payload),
      'Content-Type': 'application/json',
    },
    ...(payload ? { body: payload } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Veriff API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const createSession = createAction({
  name: 'create_session',
  displayName: 'Create Session',
  description: 'Create a Veriff verification session.',
  requireAuth: true,
  props: {
    verification: Property.Json({ displayName: 'Verification Payload', description: 'Official Veriff verification object with person/vendorData/callback fields.', required: true }),
  },
  async run(context) {
    return veriffRequest(getAuth(context), '/sessions', 'POST', { verification: (context.propsValue as { verification: unknown }).verification })
  },
})

const getSessionDecision = createAction({
  name: 'get_session_decision',
  displayName: 'Get Session Decision',
  description: 'Retrieve a Veriff session decision.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    version: Property.ShortText({ displayName: 'Decision Version', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { sessionId: string; version?: string }
    const params = new URLSearchParams()
    if (props.version) params.set('version', props.version)
    return veriffRequest(getAuth(context), `/sessions/${encodeURIComponent(props.sessionId)}/decision${params.size ? `?${params}` : ''}`)
  },
})

const getSessionPerson = createAction({
  name: 'get_session_person',
  displayName: 'Get Session Person',
  description: 'Retrieve person data associated with a Veriff session.',
  requireAuth: true,
  props: { sessionId: Property.ShortText({ displayName: 'Session ID', required: true }) },
  async run(context) {
    return veriffRequest(getAuth(context), `/sessions/${encodeURIComponent((context.propsValue as { sessionId: string }).sessionId)}/person`)
  },
})

const listSessionAttempts = createAction({
  name: 'list_session_attempts',
  displayName: 'List Session Attempts',
  description: 'List attempts for a Veriff verification session.',
  requireAuth: true,
  props: { sessionId: Property.ShortText({ displayName: 'Session ID', required: true }) },
  async run(context) {
    return veriffRequest(getAuth(context), `/sessions/${encodeURIComponent((context.propsValue as { sessionId: string }).sessionId)}/attempts`)
  },
})

const listAttemptMedia = createAction({
  name: 'list_attempt_media',
  displayName: 'List Attempt Media Metadata',
  description: 'List media metadata for an attempt. Media image retrieval is intentionally not included.',
  requireAuth: true,
  props: { attemptId: Property.ShortText({ displayName: 'Attempt ID', required: true }) },
  async run(context) {
    return veriffRequest(getAuth(context), `/attempts/${encodeURIComponent((context.propsValue as { attemptId: string }).attemptId)}/media`)
  },
})

const deleteSession = createAction({
  name: 'delete_session',
  displayName: 'Delete Session',
  description: 'Delete a Veriff session by ID.',
  requireAuth: true,
  props: {
    sessionId: Property.ShortText({ displayName: 'Session ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { sessionId: string; confirmDelete?: boolean }
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked.')
    return veriffRequest(getAuth(context), `/sessions/${encodeURIComponent(props.sessionId)}`, 'DELETE')
  },
})

const webhookEvent = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Veriff webhook payloads after configuring webhooks in Veriff.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { verification: { id: 'sample-session-id', status: 'approved' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const veriff = createPiece({
  displayName: 'Veriff',
  description: 'Identity verification sessions, decisions, attempt metadata, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/veriff.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Veriff API Credentials',
    required: true,
    props: {
      apiUrl: Property.ShortText({ displayName: 'API URL', description: 'Veriff API URL ending in /v1 from the Customer Portal.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      sharedSecret: PieceAuth.SecretText({ displayName: 'Shared Secret Key', required: true }),
    },
  }),
  actions: [createSession, getSessionDecision, getSessionPerson, listSessionAttempts, listAttemptMedia, deleteSession],
  triggers: [webhookEvent],
})
