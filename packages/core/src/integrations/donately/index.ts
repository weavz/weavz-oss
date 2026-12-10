import { createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const eventTypes = ['donation_created', 'campaign_created', 'fundraiser_created', 'recurring_donation_failed']

function payloadBody(payload: unknown): unknown {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'body' in payload) return (payload as { body?: unknown }).body
  return payload
}

const webhookTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Donately webhook events for donations, campaigns, fundraisers, or failed recurring donations.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.StaticDropdown({
      displayName: 'Event Type Filter',
      required: false,
      options: { options: eventTypes.map((value) => ({ label: value, value })) },
    }),
  },
  sampleData: { event: 'donation_created', donation: { id: 'donation-id', amount: '50.00' } },
  async onEnable(context) {
    await context.store.put('donatelyWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('donatelyWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const body = payloadBody(context.payload)
    const events = Array.isArray(body) ? body : [body]
    return events.filter((event) => {
      if (!props.eventType || !event || typeof event !== 'object' || Array.isArray(event)) return true
      const record = event as JsonObject
      return String(record.event ?? record.event_type ?? record.type ?? '') === props.eventType
    })
  },
})

export const donately = createPiece({
  displayName: 'Donately',
  description: 'Donately webhook receiver for donation, campaign, fundraiser, and recurring donation events.',
  logoUrl: 'https://weavz.io/integrations/donately.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.None(),
  actions: [],
  triggers: [webhookTrigger],
})
