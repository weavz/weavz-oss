import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type SegmentEventType = 'identify' | 'track' | 'group' | 'page' | 'screen' | 'alias' | 'batch'

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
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

async function segmentRequest(authInput: unknown, type: SegmentEventType, payload: JsonObject): Promise<unknown> {
  const writeKey = secretTextValue(authInput, 'Segment write key')
  const response = await fetch(`https://api.segment.io/v1/${type}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${btoa(`${writeKey}:`)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const body = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Segment API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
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

const identifyAction = createAction({
  name: 'identifyUser',
  displayName: 'Identify User',
  description: 'Identify a user and set traits in Segment.',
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
    return segmentRequest(context.auth, 'identify', compact({
      ...commonEventPayload(props),
      traits: parseJsonObject(props.traits, 'Traits'),
    }))
  },
})

const trackAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Track an event in Segment.',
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
    return segmentRequest(context.auth, 'track', compact({
      ...commonEventPayload(props),
      event: props.event,
      properties: parseJsonObject(props.properties, 'Properties'),
    }))
  },
})

const groupAction = createAction({
  name: 'group_user',
  displayName: 'Group User',
  description: 'Associate a user with a Segment group.',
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
    return segmentRequest(context.auth, 'group', compact({
      ...commonEventPayload(props),
      groupId: props.groupId,
      traits: parseJsonObject(props.traits, 'Group Traits'),
    }))
  },
})

const pageAction = createAction({
  name: 'page_view',
  displayName: 'Page View',
  description: 'Track a page view in Segment.',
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
    return segmentRequest(context.auth, 'page', compact({
      ...commonEventPayload(props),
      name: props.name,
      properties: parseJsonObject(props.properties, 'Properties'),
    }))
  },
})

const screenAction = createAction({
  name: 'screen_view',
  displayName: 'Screen View',
  description: 'Track a screen view in Segment.',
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
    return segmentRequest(context.auth, 'screen', compact({
      ...commonEventPayload(props),
      name: props.name,
      properties: parseJsonObject(props.properties, 'Properties'),
    }))
  },
})

const aliasAction = createAction({
  name: 'alias_user',
  displayName: 'Alias User',
  description: 'Merge a previous Segment identity into a new user ID.',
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
    return segmentRequest(context.auth, 'alias', compact({
      previousId: props.previousId,
      userId: props.userId,
      timestamp: props.timestamp,
      context: parseJsonObject(props.context, 'Context'),
      integrations: parseJsonObject(props.integrations, 'Integrations'),
    }))
  },
})

const batchAction = createAction({
  name: 'batch_events',
  displayName: 'Batch Events',
  description: 'Send a Segment batch of identify, group, track, page, or screen calls.',
  requireAuth: true,
  props: {
    batch: Property.Json({
      displayName: 'Batch',
      description: 'Array of Segment event payloads. Each item must include a type.',
      required: true,
    }),
    context: Property.Json({ displayName: 'Context', required: false }),
    integrations: Property.Json({ displayName: 'Integrations', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { batch: unknown; context?: unknown; integrations?: unknown }
    return segmentRequest(context.auth, 'batch', compact({
      batch: parseJsonArray(props.batch, 'Batch'),
      context: parseJsonObject(props.context, 'Context'),
      integrations: parseJsonObject(props.integrations, 'Integrations'),
    }))
  },
})

export const segment = createPiece({
  displayName: 'Segment',
  description: 'Send Segment HTTP Tracking API identify, track, group, page, screen, alias, and batch calls.',
  logoUrl: 'https://weavz.io/integrations/segment.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Segment Write Key',
    description: 'The write key for a Segment HTTP API source.',
    required: true,
  }),
  actions: [identifyAction, trackAction, groupAction, pageAction, screenAction, aliasAction, batchAction],
  triggers: [],
})
