import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.knock.app/v1'

async function knockRequest(apiKey: string, path: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Knock API error (${response.status}): ${error}`)
  }
  return response.json()
}

const triggerWorkflowAction = createAction({
  name: 'trigger_workflow',
  displayName: 'Trigger Workflow',
  description: 'Trigger a Knock workflow for the given recipients',
  requireAuth: true,
  props: {
    workflowKey: Property.ShortText({ displayName: 'Workflow Key', description: 'The key of the workflow to trigger', required: true }),
    recipients: Property.Json({ displayName: 'Recipients', description: 'Array of recipient user IDs or objects (max 1000)', required: true }),
    data: Property.Json({ displayName: 'Data', description: 'Optional data payload to pass to the workflow', required: false }),
    actor: Property.ShortText({ displayName: 'Actor', description: 'Optional actor user ID who triggered the workflow', required: false }),
    tenant: Property.ShortText({ displayName: 'Tenant', description: 'Optional tenant identifier', required: false }),
  },
  async run(context) {
    const { workflowKey, recipients, data, actor, tenant } = context.propsValue as unknown as {
      workflowKey: string; recipients: unknown; data?: unknown; actor?: string; tenant?: string
    }
    return knockRequest(context.auth as unknown as string, `/workflows/${workflowKey}/trigger`, 'POST', {
      recipients,
      ...(data != null ? { data } : {}),
      ...(actor != null ? { actor } : {}),
      ...(tenant != null ? { tenant } : {}),
    })
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List users in your Knock environment',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', description: 'Pagination cursor for next page', required: false }),
  },
  async run(context) {
    const { pageSize, after } = context.propsValue as unknown as { pageSize?: number; after?: string }
    const params = new URLSearchParams()
    params.set('page_size', String(pageSize ?? 50))
    if (after) params.set('after', after)
    return knockRequest(context.auth as unknown as string, `/users?${params}`, 'GET')
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a specific user by their ID',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return knockRequest(context.auth as unknown as string, `/users/${userId}`, 'GET')
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List messages sent through Knock with optional filters',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Queued', value: 'queued' },
          { label: 'Sent', value: 'sent' },
          { label: 'Delivered', value: 'delivered' },
          { label: 'Bounced', value: 'bounced' },
          { label: 'Undelivered', value: 'undelivered' },
        ],
      },
    }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const { pageSize, status, after } = context.propsValue as unknown as { pageSize?: number; status?: string; after?: string }
    const params = new URLSearchParams()
    params.set('page_size', String(pageSize ?? 50))
    if (status) params.set('status', status)
    if (after) params.set('after', after)
    return knockRequest(context.auth as unknown as string, `/messages?${params}`, 'GET')
  },
})

export const knock = createPiece({
  displayName: 'Knock',
  description: 'Notification infrastructure for developers to send multi-channel notifications',
  logoUrl: 'https://cdn.activepieces.com/pieces/knock.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Knock secret API key (sk_...)',
    required: true,
  }),
  actions: [triggerWorkflowAction, listUsersAction, getUserAction, listMessagesAction],
  triggers: [],
})
