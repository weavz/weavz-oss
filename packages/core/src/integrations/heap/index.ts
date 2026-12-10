import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://heapanalytics.com/api'

function parseObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function appId(auth: unknown): string {
  return secretTextValue(auth, 'Heap environment ID')
}

function assertOneIdentity(identity?: string, userId?: string) {
  if (identity && userId) throw new Error('Provide either Identity or User ID, not both.')
  if (!identity && !userId) throw new Error('Provide either Identity or User ID.')
}

async function heapRequest(appIdValue: string, path: string, body: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ app_id: appIdValue, ...body }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) {
    throw new Error(`Heap API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Send one server-side event to Heap.',
  requireAuth: true,
  props: {
    identity: Property.ShortText({ displayName: 'Identity', description: 'Known user identity such as email or CRM ID. Use either Identity or User ID.', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', description: 'Anonymous Heap SDK user_id. Use either User ID or Identity.', required: false }),
    event: Property.ShortText({ displayName: 'Event Name', required: true }),
    properties: Property.Json({ displayName: 'Properties', description: 'Event properties. Keys and string values should stay under Heap field limits.', required: false }),
    sessionId: Property.ShortText({ displayName: 'Session ID', required: false }),
    timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'Optional ISO 8601 timestamp.', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional key to deduplicate repeated event sends.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      identity?: string
      userId?: string
      event: string
      properties?: Record<string, unknown>
      sessionId?: string
      timestamp?: string
      idempotencyKey?: string
    }
    assertOneIdentity(props.identity, props.userId)
    return heapRequest(appId(context.auth), '/track', {
      ...(props.identity ? { identity: props.identity } : {}),
      ...(props.userId ? { user_id: props.userId } : {}),
      event: props.event,
      ...(props.properties ? { properties: parseObject(props.properties, 'Properties') } : {}),
      ...(props.sessionId ? { session_id: props.sessionId } : {}),
      ...(props.timestamp ? { timestamp: props.timestamp } : {}),
      ...(props.idempotencyKey ? { idempotency_key: props.idempotencyKey } : {}),
    })
  },
})

const identifyUserAction = createAction({
  name: 'identify_user',
  displayName: 'Identify User',
  description: 'Associate an anonymous Heap SDK user_id with a known identity.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Anonymous Heap SDK user_id.', required: true }),
    identity: Property.ShortText({ displayName: 'Identity', description: 'Known user identity such as email or CRM ID.', required: true }),
    timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'Optional ISO 8601 timestamp.', required: false }),
  },
  async run(context) {
    const { userId, identity, timestamp } = context.propsValue as unknown as { userId: string; identity: string; timestamp?: string }
    return heapRequest(appId(context.auth), '/v1/identify', {
      user_id: userId,
      identity,
      ...(timestamp ? { timestamp } : {}),
    })
  },
})

const addUserPropertiesAction = createAction({
  name: 'add_user_properties',
  displayName: 'Add User Properties',
  description: 'Add or update properties on an identified Heap user.',
  requireAuth: true,
  props: {
    identity: Property.ShortText({ displayName: 'Identity', description: 'Known user identity.', required: true }),
    properties: Property.Json({ displayName: 'Properties', description: 'User properties to set.', required: true }),
  },
  async run(context) {
    const { identity, properties } = context.propsValue as unknown as {
      identity: string
      properties: Record<string, unknown>
    }
    return heapRequest(appId(context.auth), '/add_user_properties', {
      identity,
      properties: parseObject(properties, 'Properties') || {},
    })
  },
})

const addAccountPropertiesAction = createAction({
  name: 'add_account_properties',
  displayName: 'Add Account Properties',
  description: 'Add or update account-level properties in Heap for B2B account analysis.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Configured Heap account ID value.', required: true }),
    properties: Property.Json({ displayName: 'Properties', description: 'Account properties to set.', required: true }),
  },
  async run(context) {
    const { accountId, properties } = context.propsValue as unknown as {
      accountId: string
      properties: Record<string, unknown>
    }
    return heapRequest(appId(context.auth), '/add_account_properties', {
      account_id: accountId,
      properties: parseObject(properties, 'Properties') || {},
    })
  },
})

export const heap = createPiece({
  displayName: 'Heap',
  description: 'Heap server-side event, identity, user-property, and account-property enrichment',
  logoUrl: 'https://weavz.io/integrations/heap.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'Environment ID',
    description: 'Heap environment ID, also called the app_id in Heap server-side API docs.',
    required: true,
  }),
  actions: [
    trackEventAction,
    identifyUserAction,
    addUserPropertiesAction,
    addAccountPropertiesAction,
  ],
  triggers: [],
})
