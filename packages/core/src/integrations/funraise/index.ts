import { createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

function payloadBody(payload: unknown): unknown {
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'body' in payload) return (payload as { body?: unknown }).body
  return payload
}

function headerValue(payload: unknown, name: string): string | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('headers' in payload)) return undefined
  const headers = (payload as { headers?: unknown }).headers
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return undefined
  const match = Object.entries(headers as Record<string, unknown>).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return typeof match?.[1] === 'string' ? match[1] : undefined
}

const transactionWebhookTrigger = createTrigger({
  name: 'transaction_webhook',
  displayName: 'Transaction Webhook',
  description: 'Receive Funraise transaction webhook payloads for created or edited transactions. Configure the webhook in Funraise Settings > Webhooks.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    expectedHookSecret: Property.ShortText({
      displayName: 'Expected Hook Secret',
      description: 'Optional x-hook-secret value expected from Funraise subscription verification or deliveries. This trigger does not generate the provider challenge response header.',
      required: false,
    }),
  },
  sampleData: { transactionId: 'txn_123', amount: 100, supporter: { email: 'donor@example.org' } },
  async onEnable(context) {
    await context.store.put('funraiseWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('funraiseWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { expectedHookSecret?: string }
    const hookSecret = headerValue(context.payload, 'x-hook-secret')
    if (props.expectedHookSecret && hookSecret && hookSecret !== props.expectedHookSecret) {
      throw new Error('Funraise webhook x-hook-secret did not match the expected value.')
    }
    const body = payloadBody(context.payload)
    if (Array.isArray(body)) return body
    if (body && typeof body === 'object') return [body as JsonObject]
    return [{ body }]
  },
})

export const funraise = createPiece({
  displayName: 'Funraise',
  description: 'Funraise transaction webhook receiver for nonprofit fundraising operations.',
  logoUrl: 'https://weavz.io/integrations/funraise.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.None(),
  actions: [],
  triggers: [transactionWebhookTrigger],
})
