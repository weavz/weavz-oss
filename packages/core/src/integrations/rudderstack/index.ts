import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type RudderStackAuth = {
  writeKey?: string
  dataPlaneUrl?: string
}

const RUDDERSTACK_EVENT_TYPES = ['track', 'identify', 'page', 'screen', 'group', 'alias', 'batch'] as const

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(authInput: unknown): { writeKey: string; dataPlaneUrl: string } {
  const auth = customAuthProps<RudderStackAuth>(authInput, 'RudderStack authentication')
  if (typeof auth.writeKey !== 'string' || !auth.writeKey.trim()) {
    throw new Error('RudderStack source write key is required.')
  }
  if (typeof auth.dataPlaneUrl !== 'string' || !auth.dataPlaneUrl.trim()) {
    throw new Error('RudderStack data plane URL is required.')
  }
  const url = new URL(auth.dataPlaneUrl.trim())
  if (url.protocol !== 'https:') throw new Error('RudderStack data plane URL must start with https://.')
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('RudderStack data plane URL must not include credentials, query parameters, or fragments.')
  }
  return {
    writeKey: auth.writeKey.trim(),
    dataPlaneUrl: url.origin,
  }
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${fieldName} must be a JSON object.`)
  return parsed
}

function parseJsonArray(value: unknown, fieldName: string): unknown[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) throw new Error(`${fieldName} must be a JSON array.`)
  return parsed
}

function compact(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!hasValue(entry)) continue
    if (Array.isArray(entry) && entry.length === 0) continue
    if (isRecord(entry) && Object.keys(entry).length === 0) continue
    result[key] = entry
  }
  return result
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function sendEvent(authInput: unknown, type: typeof RUDDERSTACK_EVENT_TYPES[number], payload: JsonObject): Promise<unknown> {
  const auth = getAuth(authInput)
  const response = await fetch(`${auth.dataPlaneUrl}/v1/${type}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${btoa(`${auth.writeKey}:`)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const body = await readResponse(response)
  if (!response.ok) {
    throw new Error(`RudderStack API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

function commonEventPayload(props: {
  userId?: string
  anonymousId?: string
  timestamp?: string
  context?: unknown
  integrations?: unknown
}): JsonObject {
  if (!props.userId && !props.anonymousId) throw new Error('Provide either User ID or Anonymous ID.')
  return compact({
    userId: props.userId,
    anonymousId: props.anonymousId,
    timestamp: props.timestamp,
    context: parseJsonObject(props.context, 'Context'),
    integrations: parseJsonObject(props.integrations, 'Integrations'),
  })
}

const commonProps = {
  userId: Property.ShortText({ displayName: 'User ID', required: false }),
  anonymousId: Property.ShortText({ displayName: 'Anonymous ID', required: false }),
  timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'Optional ISO-8601 timestamp.', required: false }),
  context: Property.Json({ displayName: 'Context', required: false }),
  integrations: Property.Json({ displayName: 'Integrations', required: false }),
}

const trackAction = createAction({
  name: 'track',
  displayName: 'Track Event',
  description: 'Send a RudderStack track event.',
  requireAuth: true,
  props: {
    ...commonProps,
    event: Property.ShortText({ displayName: 'Event', required: true }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      userId?: string
      anonymousId?: string
      timestamp?: string
      context?: unknown
      integrations?: unknown
      event: string
      properties?: unknown
    }
    return sendEvent(context.auth, 'track', compact({
      ...commonEventPayload(props),
      event: props.event,
      properties: parseJsonObject(props.properties, 'Properties'),
    }))
  },
})

const identifyAction = createAction({
  name: 'identify',
  displayName: 'Identify User',
  description: 'Send a RudderStack identify call with user traits.',
  requireAuth: true,
  props: {
    ...commonProps,
    traits: Property.Json({ displayName: 'Traits', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      userId?: string
      anonymousId?: string
      timestamp?: string
      context?: unknown
      integrations?: unknown
      traits?: unknown
    }
    return sendEvent(context.auth, 'identify', compact({
      ...commonEventPayload(props),
      traits: parseJsonObject(props.traits, 'Traits'),
    }))
  },
})

const groupAction = createAction({
  name: 'group',
  displayName: 'Group User',
  description: 'Associate a user with a RudderStack group.',
  requireAuth: true,
  props: {
    ...commonProps,
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    traits: Property.Json({ displayName: 'Group Traits', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      userId?: string
      anonymousId?: string
      timestamp?: string
      context?: unknown
      integrations?: unknown
      groupId: string
      traits?: unknown
    }
    return sendEvent(context.auth, 'group', compact({
      ...commonEventPayload(props),
      groupId: props.groupId,
      traits: parseJsonObject(props.traits, 'Group Traits'),
    }))
  },
})

const pageAction = createAction({
  name: 'page',
  displayName: 'Page View',
  description: 'Send a RudderStack page call.',
  requireAuth: true,
  props: {
    ...commonProps,
    name: Property.ShortText({ displayName: 'Page Name', required: false }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      userId?: string
      anonymousId?: string
      timestamp?: string
      context?: unknown
      integrations?: unknown
      name?: string
      properties?: unknown
    }
    return sendEvent(context.auth, 'page', compact({
      ...commonEventPayload(props),
      name: props.name,
      properties: parseJsonObject(props.properties, 'Properties'),
    }))
  },
})

const screenAction = createAction({
  name: 'screen',
  displayName: 'Screen View',
  description: 'Send a RudderStack screen call.',
  requireAuth: true,
  props: {
    ...commonProps,
    name: Property.ShortText({ displayName: 'Screen Name', required: true }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      userId?: string
      anonymousId?: string
      timestamp?: string
      context?: unknown
      integrations?: unknown
      name: string
      properties?: unknown
    }
    return sendEvent(context.auth, 'screen', compact({
      ...commonEventPayload(props),
      name: props.name,
      properties: parseJsonObject(props.properties, 'Properties'),
    }))
  },
})

const aliasAction = createAction({
  name: 'alias',
  displayName: 'Alias User',
  description: 'Merge a previous RudderStack identity into a new user ID.',
  requireAuth: true,
  props: {
    previousId: Property.ShortText({ displayName: 'Previous ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    timestamp: Property.ShortText({ displayName: 'Timestamp', required: false }),
    context: Property.Json({ displayName: 'Context', required: false }),
    integrations: Property.Json({ displayName: 'Integrations', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      previousId: string
      userId: string
      timestamp?: string
      context?: unknown
      integrations?: unknown
    }
    return sendEvent(context.auth, 'alias', compact({
      previousId: props.previousId,
      userId: props.userId,
      timestamp: props.timestamp,
      context: parseJsonObject(props.context, 'Context'),
      integrations: parseJsonObject(props.integrations, 'Integrations'),
    }))
  },
})

const batchAction = createAction({
  name: 'batch',
  displayName: 'Batch Events',
  description: 'Send a batch of RudderStack identify, group, track, page, screen, or alias calls.',
  requireAuth: true,
  props: {
    batch: Property.Json({
      displayName: 'Batch',
      description: 'Array of RudderStack event payloads. Each item must include a type.',
      required: true,
    }),
    context: Property.Json({ displayName: 'Context', required: false }),
    integrations: Property.Json({ displayName: 'Integrations', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { batch: unknown; context?: unknown; integrations?: unknown }
    return sendEvent(context.auth, 'batch', compact({
      batch: parseJsonArray(props.batch, 'Batch'),
      context: parseJsonObject(props.context, 'Context'),
      integrations: parseJsonObject(props.integrations, 'Integrations'),
    }))
  },
})

export const rudderstack = createPiece({
  displayName: 'RudderStack',
  description: 'Send Customer Data Platform events to RudderStack HTTP sources.',
  logoUrl: 'https://weavz.io/integrations/rudderstack.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'RudderStack HTTP Source',
    description: 'HTTP source write key and data plane URL from your RudderStack source settings.',
    required: true,
    props: {
      writeKey: PieceAuth.SecretText({ displayName: 'Source Write Key', required: true }),
      dataPlaneUrl: Property.ShortText({
        displayName: 'Data Plane URL',
        description: 'The data plane URL shown on the source Connections tab.',
        required: true,
      }),
    },
  }),
  actions: [trackAction, identifyAction, groupAction, pageAction, screenAction, aliasAction, batchAction],
  triggers: [],
})
