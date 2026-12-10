import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.gupshup.io/wa/api/v1'

function apiKey(auth: unknown) {
  return String(auth ?? '').trim()
}

async function gupshupFormRequest(auth: unknown, path: string, body: URLSearchParams) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      apikey: apiKey(auth),
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Gupshup API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendSessionMessageAction = createAction({
  name: 'send_session_message',
  displayName: 'Send Session Message',
  description: 'Send a WhatsApp session/free-form message through Gupshup within the allowed customer-service window.',
  requireAuth: true,
  props: {
    source: Property.ShortText({ displayName: 'Source Number', required: true }),
    destination: Property.ShortText({ displayName: 'Destination Number', required: true }),
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    message: Property.LongText({ displayName: 'Message JSON', description: 'Gupshup message JSON string, for example {"type":"text","text":"Hello"}.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { source: string; destination: string; appName: string; message: string }
    const body = new URLSearchParams({
      channel: 'whatsapp',
      source: props.source,
      destination: props.destination,
      'src.name': props.appName,
      message: props.message,
    })
    return gupshupFormRequest(context.auth, '/msg', body)
  },
})

const sendTemplateMessageAction = createAction({
  name: 'send_template_message',
  displayName: 'Send Template Message',
  description: 'Send an approved WhatsApp template message through Gupshup.',
  requireAuth: true,
  props: {
    source: Property.ShortText({ displayName: 'Source Number', required: true }),
    destination: Property.ShortText({ displayName: 'Destination Number', required: true }),
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    template: Property.LongText({ displayName: 'Template JSON', description: 'Gupshup template JSON string containing template ID/name and params.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { source: string; destination: string; appName: string; template: string }
    const body = new URLSearchParams({
      source: props.source,
      destination: props.destination,
      'src.name': props.appName,
      template: props.template,
    })
    return gupshupFormRequest(context.auth, '/template/msg', body)
  },
})

const optInUserAction = createAction({
  name: 'opt_in_user',
  displayName: 'Opt In User',
  description: 'Mark a WhatsApp user as opted in for a Gupshup app.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    user: Property.ShortText({ displayName: 'User Phone Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; user: string }
    return gupshupFormRequest(context.auth, `/app/opt/in/${encodeURIComponent(props.appName)}`, new URLSearchParams({ user: props.user }))
  },
})

const optOutUserAction = createAction({
  name: 'opt_out_user',
  displayName: 'Opt Out User',
  description: 'Mark a WhatsApp user as opted out for a Gupshup app.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    user: Property.ShortText({ displayName: 'User Phone Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; user: string }
    return gupshupFormRequest(context.auth, `/app/opt/out/${encodeURIComponent(props.appName)}`, new URLSearchParams({ user: props.user }))
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Gupshup WhatsApp inbound message and status webhooks. Signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', description: 'Optional exact type/event filter.', required: false }),
  },
  sampleData: { type: 'message', payload: { id: 'message-id', source: '15551234567' } },
  async onEnable(context) {
    await context.store.put('gupshupWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('gupshupWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { type?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.type && String(body.type ?? body.event ?? '') !== props.type) return []
    return [body]
  },
})

export const gupshup = createPiece({
  displayName: 'Gupshup',
  description: 'Gupshup WhatsApp Business messaging, templates, opt-in management, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/gupshup.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Gupshup API key.',
    required: true,
  }),
  actions: [sendSessionMessageAction, sendTemplateMessageAction, optInUserAction, optOutUserAction],
  triggers: [webhookTrigger],
})
