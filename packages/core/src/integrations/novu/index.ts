import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.novu.co/v1'

async function novuRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `ApiKey ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Novu API error (${response.status}): ${error}`)
  }
  return response.json()
}

const triggerEventAction = createAction({
  name: 'trigger_event',
  displayName: 'Trigger Event',
  description: 'Trigger a notification workflow event to one or more subscribers',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Workflow Identifier', description: 'The trigger identifier of the workflow template', required: true }),
    subscriberId: Property.ShortText({ displayName: 'Subscriber ID', description: 'The subscriber ID to notify', required: true }),
    email: Property.ShortText({ displayName: 'Subscriber Email', description: 'Optional email for the subscriber', required: false }),
    payload: Property.LongText({ displayName: 'Payload (JSON)', description: 'JSON object with template variables', required: false }),
  },
  async run(context) {
    const { name, subscriberId, email, payload } = context.propsValue as unknown as {
      name: string; subscriberId: string; email?: string; payload?: string
    }
    const to: Record<string, unknown> = { subscriberId }
    if (email) to.email = email
    let parsedPayload: Record<string, unknown> = {}
    if (payload) {
      try { parsedPayload = JSON.parse(payload) } catch { throw new Error('Invalid JSON in payload') }
    }
    return novuRequest(context.auth as unknown as string, '/events/trigger', 'POST', {
      name,
      to,
      payload: parsedPayload,
    })
  },
})

const listSubscribersAction = createAction({
  name: 'list_subscribers',
  displayName: 'List Subscribers',
  description: 'List all subscribers in your Novu environment',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 0))
    params.set('limit', String(limit ?? 10))
    return novuRequest(context.auth as unknown as string, `/subscribers?${params}`)
  },
})

const createSubscriberAction = createAction({
  name: 'create_subscriber',
  displayName: 'Create Subscriber',
  description: 'Create a new subscriber in Novu',
  requireAuth: true,
  props: {
    subscriberId: Property.ShortText({ displayName: 'Subscriber ID', description: 'Unique subscriber identifier', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const { subscriberId, email, firstName, lastName, phone } = context.propsValue as unknown as {
      subscriberId: string; email?: string; firstName?: string; lastName?: string; phone?: string
    }
    const body: Record<string, unknown> = { subscriberId }
    if (email) body.email = email
    if (firstName) body.firstName = firstName
    if (lastName) body.lastName = lastName
    if (phone) body.phone = phone
    return novuRequest(context.auth as unknown as string, '/subscribers', 'POST', body)
  },
})

const listNotificationsAction = createAction({
  name: 'list_notifications',
  displayName: 'List Notifications',
  description: 'List the activity feed of notifications',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    channels: Property.ShortText({ displayName: 'Channel', description: 'Filter by channel (e.g., email, sms, push, in_app)', required: false }),
  },
  async run(context) {
    const { page, channels } = context.propsValue as unknown as { page?: number; channels?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 0))
    if (channels) params.set('channels', channels)
    return novuRequest(context.auth as unknown as string, `/notifications?${params}`)
  },
})

const getSubscriberAction = createAction({
  name: 'get_subscriber',
  displayName: 'Get Subscriber',
  description: 'Get a specific subscriber by their subscriber ID',
  requireAuth: true,
  props: {
    subscriberId: Property.ShortText({ displayName: 'Subscriber ID', required: true }),
  },
  async run(context) {
    const { subscriberId } = context.propsValue as unknown as { subscriberId: string }
    return novuRequest(context.auth as unknown as string, `/subscribers/${encodeURIComponent(subscriberId)}`)
  },
})

export const novu = createPiece({
  displayName: 'Novu',
  description: 'Open-source notification infrastructure for developers',
  logoUrl: 'https://cdn.activepieces.com/pieces/novu.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Novu API key',
    required: true,
  }),
  actions: [triggerEventAction, listSubscribersAction, createSubscriberAction, getSubscriberAction, listNotificationsAction],
  triggers: [],
})
