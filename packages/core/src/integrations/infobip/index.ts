import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function infobipRequest(
  auth: { apiKey: string; baseUrl: string },
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const base = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Authorization': `App ${auth.apiKey}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Infobip API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS message via Infobip',
  requireAuth: true,
  props: {
    from: Property.ShortText({
      displayName: 'From',
      description: 'Sender ID or phone number',
      required: true,
    }),
    to: Property.ShortText({
      displayName: 'To',
      description: 'Recipient phone number in international format (e.g. 14151234567)',
      required: true,
    }),
    text: Property.LongText({
      displayName: 'Message Text',
      description: 'Text content of the SMS message',
      required: true,
    }),
    notifyUrl: Property.ShortText({
      displayName: 'Notify URL',
      description: 'Optional webhook URL for delivery reports',
      required: false,
    }),
  },
  async run(context) {
    const { from, to, text, notifyUrl } = context.propsValue as unknown as {
      from: string
      to: string
      text: string
      notifyUrl?: string
    }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    return infobipRequest(auth, '/sms/2/text/advanced', 'POST', {
      messages: [
        {
          from,
          destinations: [{ to }],
          text,
          ...(notifyUrl && { notifyUrl }),
        },
      ],
    })
  },
})

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send a transactional email via Infobip',
  requireAuth: true,
  props: {
    from: Property.ShortText({
      displayName: 'From',
      description: 'Sender email address',
      required: true,
    }),
    to: Property.ShortText({
      displayName: 'To',
      description: 'Recipient email address',
      required: true,
    }),
    subject: Property.ShortText({
      displayName: 'Subject',
      required: true,
    }),
    text: Property.LongText({
      displayName: 'Text Body',
      description: 'Plain text body of the email',
      required: false,
    }),
    html: Property.LongText({
      displayName: 'HTML Body',
      description: 'HTML body of the email',
      required: false,
    }),
  },
  async run(context) {
    const { from, to, subject, text, html } = context.propsValue as unknown as {
      from: string
      to: string
      subject: string
      text?: string
      html?: string
    }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    // Infobip email API uses multipart/form-data but we use the JSON-compatible approach
    const formData = new FormData()
    formData.append('from', from)
    formData.append('to', to)
    formData.append('subject', subject)
    if (text) formData.append('text', text)
    if (html) formData.append('html', html)

    const base = auth.baseUrl.replace(/\/$/, '')
    const response = await fetch(`${base}/email/3/send`, {
      method: 'POST',
      headers: {
        'Authorization': `App ${auth.apiKey}`,
      },
      body: formData,
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Infobip Email API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

const getDeliveryReportAction = createAction({
  name: 'get_delivery_report',
  displayName: 'Get Delivery Report',
  description: 'Get delivery reports for sent SMS messages',
  requireAuth: true,
  props: {
    bulkId: Property.ShortText({
      displayName: 'Bulk ID',
      description: 'Filter by bulk ID (optional)',
      required: false,
    }),
    messageId: Property.ShortText({
      displayName: 'Message ID',
      description: 'Filter by message ID (optional)',
      required: false,
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { bulkId, messageId, limit } = context.propsValue as unknown as {
      bulkId?: string
      messageId?: string
      limit?: number
    }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    if (bulkId) params.set('bulkId', bulkId)
    if (messageId) params.set('messageId', messageId)
    return infobipRequest(auth, `/sms/1/reports?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Infobip',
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
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as {
      method: string
      path: string
      body?: Record<string, unknown>
    }
    const auth = context.auth as unknown as { apiKey: string; baseUrl: string }
    return infobipRequest(auth, path, method, body ?? undefined)
  },
})

const messageReceivedTrigger = createTrigger({
  name: 'message_received',
  displayName: 'Message Received',
  description: 'Triggers when an inbound SMS or message is received',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    keyword: Property.ShortText({
      displayName: 'Keyword Filter',
      description: 'Optional keyword to filter inbound messages',
      required: false,
    }),
  },
  sampleData: {
    results: [
      {
        messageId: 'abc123',
        from: '14151234567',
        to: '14159876543',
        text: 'Hello World',
        receivedAt: '2024-01-01T00:00:00Z',
        smsCount: 1,
      },
    ],
  },
  async onEnable(context) {
    // Store webhook URL so it can be configured via Infobip portal or API
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.put('webhookUrl', null)
  },
  async run(context) {
    const payload = context.payload.body as Record<string, unknown>
    // Infobip sends results array for inbound messages
    const results = (payload.results as unknown[]) ?? [payload]
    return results
  },
})

export const infobip = createPiece({
  displayName: 'Infobip',
  description: 'Global communications platform for SMS, email, and messaging',
  logoUrl: 'https://weavz.io/integrations/infobip.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Infobip Credentials',
    description: 'Your Infobip API key and account base URL',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your Infobip API key',
        required: true,
      }),
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'Your Infobip base URL (e.g. https://xxxxx.api.infobip.com)',
        required: true,
        defaultValue: 'https://api.infobip.com',
      }),
    },
  }),
  actions: [sendSmsAction, sendEmailAction, getDeliveryReportAction, customApiCallAction],
  triggers: [messageReceivedTrigger],
})
