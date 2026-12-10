import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.courier.com'

async function courierRequest(apiKey: string, path: string, method: string, body?: Record<string, unknown>) {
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
    throw new Error(`Courier API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a notification message via Courier',
  requireAuth: true,
  props: {
    recipientId: Property.ShortText({ displayName: 'Recipient ID', description: 'The user or profile ID to send the message to', required: true }),
    templateId: Property.ShortText({ displayName: 'Template/Event ID', description: 'The notification template (event) ID to use', required: true }),
    data: Property.Json({ displayName: 'Data', description: 'Optional data payload to merge into the template', required: false }),
    email: Property.ShortText({ displayName: 'Email Override', description: 'Optional email address override for the recipient', required: false }),
  },
  async run(context) {
    const { recipientId, templateId, data, email } = context.propsValue as unknown as {
      recipientId: string; templateId: string; data?: unknown; email?: string
    }
    const message: Record<string, unknown> = {
      to: {
        user_id: recipientId,
        ...(email != null ? { email } : {}),
      },
      template: templateId,
      ...(data != null ? { data } : {}),
    }
    return courierRequest(context.auth as unknown as string, '/send', 'POST', { message })
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List messages that have been sent through Courier',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor for the next page', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as unknown as { cursor?: string }
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    const query = params.toString() ? `?${params}` : ''
    return courierRequest(context.auth as unknown as string, `/messages${query}`, 'GET')
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get details about a specific sent message',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return courierRequest(context.auth as unknown as string, `/messages/${messageId}`, 'GET')
  },
})

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get a user profile by ID from Courier',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as unknown as { userId: string }
    return courierRequest(context.auth as unknown as string, `/profiles/${userId}`, 'GET')
  },
})

export const courier = createPiece({
  displayName: 'Courier',
  description: 'Multi-channel notification infrastructure for developers',
  logoUrl: 'https://cdn.activepieces.com/pieces/courier.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Courier API key (Bearer token)',
    required: true,
  }),
  actions: [sendMessageAction, listMessagesAction, getMessageAction, getProfileAction],
  triggers: [],
})
