import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type AfricasTalkingAuth = { username: string; apiKey: string; environment?: string }
type JsonObject = Record<string, unknown>

function authValue(auth: unknown) {
  return auth as AfricasTalkingAuth
}

function baseUrl(auth: AfricasTalkingAuth) {
  return auth.environment === 'sandbox' ? 'https://api.sandbox.africastalking.com/version1' : 'https://api.africastalking.com/version1'
}

function query(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function africasTalkingRequest(auth: AfricasTalkingAuth, path: string, method = 'GET', body?: URLSearchParams) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      apiKey: auth.apiKey,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    ...(body ? { body: body.toString() } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Africa's Talking API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: "Send an SMS message through Africa's Talking.",
  requireAuth: true,
  props: {
    to: Property.Array({ displayName: 'To', description: 'Recipient phone numbers.', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    from: Property.ShortText({ displayName: 'From', description: 'Optional registered sender ID or short code.', required: false }),
    bulkSmsMode: Property.Number({ displayName: 'Bulk SMS Mode', description: 'Optional provider bulkSMSMode value.', required: false }),
    enqueue: Property.Checkbox({ displayName: 'Enqueue', description: 'Ask provider to queue for retry when possible.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to: unknown[]; message: string; from?: string; bulkSmsMode?: number; enqueue?: boolean }
    const auth = authValue(context.auth)
    const recipients = Array.isArray(props.to) ? props.to.map(String).filter(Boolean).join(',') : ''
    if (!recipients) throw new Error('At least one recipient is required.')
    const body = new URLSearchParams({ username: auth.username, to: recipients, message: props.message })
    if (props.from) body.set('from', props.from)
    if (props.bulkSmsMode !== undefined) body.set('bulkSMSMode', String(props.bulkSmsMode))
    if (props.enqueue === true) body.set('enqueue', '1')
    return africasTalkingRequest(auth, '/messaging', 'POST', body)
  },
})

const fetchInboxMessagesAction = createAction({
  name: 'fetch_inbox_messages',
  displayName: 'Fetch Inbox Messages',
  description: "Fetch a bounded page of inbound SMS messages from Africa's Talking.",
  requireAuth: true,
  props: {
    lastReceivedId: Property.Number({ displayName: 'Last Received ID', description: 'Fetch messages after this provider ID.', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { lastReceivedId?: number }
    const auth = authValue(context.auth)
    return africasTalkingRequest(auth, `/messaging${query({ username: auth.username, lastReceivedId: props.lastReceivedId ?? 0 })}`)
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: "Receive Africa's Talking delivery report or inbound SMS callbacks. Signature verification is not performed by this trigger.",
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    phoneNumber: Property.ShortText({ displayName: 'Phone Number Filter', description: 'Optional destination phone number filter.', required: false }),
  },
  sampleData: { from: '+254700000000', to: '12345', text: 'Hello', id: 'message-id' },
  async onEnable(context) {
    await context.store.put('africasTalkingWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('africasTalkingWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { phoneNumber?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.phoneNumber && String(body.to ?? '') !== props.phoneNumber) return []
    return [body]
  },
})

export const africasTalking = createPiece({
  displayName: "Africa's Talking",
  description: 'African SMS API for sending messages, fetching inbox messages, and callbacks.',
  logoUrl: 'https://weavz.io/integrations/africas-talking.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: "Africa's Talking Credentials",
    description: "Username and API key from Africa's Talking.",
    required: true,
    props: {
      username: Property.ShortText({ displayName: 'Username', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
    },
  }),
  actions: [sendSmsAction, fetchInboxMessagesAction],
  triggers: [webhookTrigger],
})
