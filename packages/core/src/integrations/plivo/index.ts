import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

function plivoBaseUrl(authId: string) {
  return `https://api.plivo.com/v1/Account/${authId}`
}

function basicAuth(authId: string, authToken: string) {
  // btoa is available in both browsers and modern Node.js / CF Workers
  return 'Basic ' + btoa(`${authId}:${authToken}`)
}

async function plivoRequest(
  auth: { authId: string; authToken: string },
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const url = `${plivoBaseUrl(auth.authId)}${path}`
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': basicAuth(auth.authId, auth.authToken),
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Plivo API error (${response.status}): ${error}`)
  }
  // 204 No Content
  if (response.status === 204) return {}
  return response.json()
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS message via Plivo',
  requireAuth: true,
  props: {
    src: Property.ShortText({
      displayName: 'From Number',
      description: 'Plivo phone number to send from (E.164 format, e.g. +14151234567)',
      required: true,
    }),
    dst: Property.ShortText({
      displayName: 'To Number',
      description: 'Recipient phone number (E.164 format, e.g. +14159876543)',
      required: true,
    }),
    text: Property.LongText({
      displayName: 'Message',
      description: 'Text content of the SMS',
      required: true,
    }),
  },
  async run(context) {
    const { src, dst, text } = context.propsValue as unknown as { src: string; dst: string; text: string }
    const auth = context.auth as unknown as { authId: string; authToken: string }
    return plivoRequest(auth, '/Message/', 'POST', { src, dst, text })
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List SMS/MMS messages in your Plivo account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    messageDirection: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      options: {
        options: [
          { label: 'All', value: '' },
          { label: 'Inbound', value: 'inbound' },
          { label: 'Outbound', value: 'outbound' },
        ],
      },
    }),
  },
  async run(context) {
    const { limit, offset, messageDirection } = context.propsValue as unknown as {
      limit?: number
      offset?: number
      messageDirection?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 20))
    params.set('offset', String(offset ?? 0))
    if (messageDirection) params.set('message_direction', messageDirection)
    const auth = context.auth as unknown as { authId: string; authToken: string }
    return plivoRequest(auth, `/Message/?${params}`)
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get details of a specific message by UUID',
  requireAuth: true,
  props: {
    messageUuid: Property.ShortText({ displayName: 'Message UUID', required: true }),
  },
  async run(context) {
    const { messageUuid } = context.propsValue as unknown as { messageUuid: string }
    const auth = context.auth as unknown as { authId: string; authToken: string }
    return plivoRequest(auth, `/Message/${messageUuid}/`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Plivo',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'Path relative to /v1/Account/{authId} (e.g. "/Message/")',
      required: true,
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as {
      method: string
      path: string
      body?: Record<string, unknown>
    }
    const auth = context.auth as unknown as { authId: string; authToken: string }
    return plivoRequest(auth, path, method, body ?? undefined)
  },
})

const smsReceivedTrigger = createTrigger({
  name: 'sms_received',
  displayName: 'SMS Received',
  description: 'Triggers when an inbound SMS is received on your Plivo number',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    phoneNumber: Property.ShortText({
      displayName: 'Plivo Phone Number',
      description: 'Your Plivo phone number to receive SMS on (E.164 format)',
      required: true,
    }),
  },
  sampleData: {
    From: '+14151234567',
    To: '+14159876543',
    Text: 'Hello World',
    MessageUUID: 'abc-123',
    Type: 'sms',
  },
  async onEnable(context) {
    const { phoneNumber } = context.propsValue as unknown as { phoneNumber: string }
    const auth = context.auth as unknown as { authId: string; authToken: string }
    // Update the phone number's application to point to our webhook URL
    // First list phone numbers to find the UUID for this number
    const numbers = await plivoRequest(auth, `/Number/?number=${encodeURIComponent(phoneNumber)}`) as {
      objects?: Array<{ number: string; number_type: string }>
    }
    await context.store.put('webhookUrl', context.webhookUrl)
    await context.store.put('phoneNumber', phoneNumber)
    await context.store.put('numbers', numbers)
  },
  async onDisable(context) {
    // No-op: Plivo webhook config is done via the dashboard or app setup
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const plivo = createPiece({
  displayName: 'Plivo',
  description: 'Cloud communications platform for SMS and voice',
  logoUrl: 'https://weavz.io/integrations/plivo.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Plivo Credentials',
    description: 'Your Plivo Auth ID and Auth Token from the console',
    required: true,
    props: {
      authId: Property.ShortText({
        displayName: 'Auth ID',
        description: 'Your Plivo Auth ID (found on the Plivo Console dashboard)',
        required: true,
      }),
      authToken: Property.ShortText({
        displayName: 'Auth Token',
        description: 'Your Plivo Auth Token',
        required: true,
      }),
    },
  }),
  actions: [sendSmsAction, listMessagesAction, getMessageAction, customApiCallAction],
  triggers: [smsReceivedTrigger],
})
