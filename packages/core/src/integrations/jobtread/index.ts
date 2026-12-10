import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.jobtread.com/pave'

type JobTreadAuth = {
  grantKey: string
}

function getGrantKey(auth: unknown): string {
  const grantKey = (auth as JobTreadAuth | undefined)?.grantKey
  if (!grantKey) throw new Error('JobTread grant key is required')
  return grantKey
}

function parseJson(value: unknown, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  if (value == null || value === '') return fallback
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>
  return value as Record<string, unknown>
}

async function jobtreadRequest(grantKey: string, query: Record<string, unknown>, timeZone?: string) {
  const response = await fetch(BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: {
        $: { grantKey, ...(timeZone ? { timeZone } : {}) },
        ...query,
      },
    }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`JobTread API error (${response.status}): ${text}`)
  return data
}

const getCurrentGrantAction = createAction({
  name: 'get_current_grant',
  displayName: 'Get Current Grant',
  description: 'Get the user and organization context for the configured JobTread grant.',
  requireAuth: true,
  props: {},
  async run(context) {
    return jobtreadRequest(getGrantKey(context.auth), {
      currentGrant: {
        id: {},
        user: { id: {}, name: {}, email: {} },
        organizations: { nodes: { id: {}, name: {} } },
      },
    })
  },
})

const executePaveQueryAction = createAction({
  name: 'execute_pave_query',
  displayName: 'Execute Pave Query',
  description: 'Execute an official JobTread Pave query object using the configured grant key.',
  requireAuth: true,
  props: {
    query: Property.Json({
      displayName: 'Pave Query',
      description: 'JSON object containing JobTread Pave fields. The grantKey wrapper is added automatically.',
      required: true,
    }),
    timeZone: Property.ShortText({
      displayName: 'Time Zone',
      description: 'Optional IANA time zone passed to JobTread, for example America/Chicago.',
      required: false,
    }),
  },
  async run(context) {
    const { query, timeZone } = context.propsValue as unknown as { query: unknown; timeZone?: string }
    return jobtreadRequest(getGrantKey(context.auth), parseJson(query), timeZone)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List JobTread webhooks for an organization.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    size: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { organizationId, size } = context.propsValue as unknown as { organizationId: string; size?: number }
    return jobtreadRequest(getGrantKey(context.auth), {
      organization: {
        $: { id: organizationId },
        id: {},
        webhooks: {
          $: { size: size ?? 20 },
          nodes: { id: {}, createdAt: {}, url: {}, eventTypes: {}, error: {} },
        },
      },
    })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a JobTread webhook for all events or a supplied list of event type names.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    eventTypes: Property.Json({
      displayName: 'Event Types',
      description: 'Optional JSON array of JobTread event type names. Omit or pass [] for all events.',
      required: false,
    }),
  },
  async run(context) {
    const { organizationId, url, eventTypes } = context.propsValue as unknown as {
      organizationId: string
      url: string
      eventTypes?: unknown
    }
    return jobtreadRequest(getGrantKey(context.auth), {
      createWebhook: {
        $: { organizationId, url, eventTypes: eventTypes ? parseJsonArray(eventTypes) : [] },
        id: {},
        createdAt: {},
        url: {},
        eventTypes: {},
        error: {},
      },
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a JobTread webhook by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as unknown as { webhookId: string }
    return jobtreadRequest(getGrantKey(context.auth), {
      deleteWebhook: { $: { id: webhookId }, id: {} },
    })
  },
})

function parseJsonArray(value: unknown): unknown[] {
  if (value == null || value === '') return []
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return JSON.parse(value) as unknown[]
  return value as unknown[]
}

const eventReceivedTrigger = createTrigger({
  name: 'event_received',
  displayName: 'Event Received',
  description: 'Triggers when JobTread sends an event to a managed webhook.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    eventTypes: Property.Json({
      displayName: 'Event Types',
      description: 'Optional JSON array of JobTread event type names. Omit or pass [] for all events.',
      required: false,
    }),
  },
  sampleData: { eventType: 'task.updated', id: 'evt_123' },
  async onEnable(context) {
    const { organizationId, eventTypes } = context.propsValue as unknown as {
      organizationId: string
      eventTypes?: unknown
    }
    const result = await jobtreadRequest(getGrantKey(context.auth), {
      createWebhook: {
        $: {
          organizationId,
          url: context.webhookUrl,
          eventTypes: eventTypes ? parseJsonArray(eventTypes) : [],
        },
        id: {},
      },
    }) as { createWebhook?: { id?: string } }
    if (result.createWebhook?.id) await context.store.put('webhookId', result.createWebhook.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string | undefined
    if (webhookId) {
      await jobtreadRequest(getGrantKey(context.auth), { deleteWebhook: { $: { id: webhookId }, id: {} } })
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const jobtread = createPiece({
  displayName: 'JobTread',
  description: 'Construction estimating, job management, and project finance workflows through JobTread Open API.',
  logoUrl: 'https://weavz.io/integrations/jobtread.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'JobTread Grant',
    description: 'Use a JobTread API grant key from the JobTread API settings.',
    required: true,
    props: {
      grantKey: PieceAuth.SecretText({ displayName: 'Grant Key', required: true }),
    },
  }),
  actions: [
    getCurrentGrantAction,
    executePaveQueryAction,
    listWebhooksAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [eventReceivedTrigger],
})
