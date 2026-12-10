import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type YocoAuth = {
  secretKey: string
  webhookSecret?: string
  environment?: string
}

function getAuth(auth: unknown): YocoAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: YocoAuth }).props : auth as YocoAuth | undefined
  if (!value?.secretKey) throw new Error('Yoco secret key is required.')
  return value
}

function baseUrl(auth: YocoAuth): string {
  return auth.environment === 'sandbox' ? 'https://api.yocosandbox.com' : 'https://api.yoco.com'
}

function clean(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') result[key] = value
  }
  return result
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function yocoRequest(auth: YocoAuth, path: string, method = 'GET', body?: unknown, query?: Record<string, unknown>) {
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, query)}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.secretKey}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Yoco API error (${response.status}): ${text}`)
  return data
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function toBase64(bytes: ArrayBuffer): string {
  let binary = ''
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hmacSha256Base64RawKey(secretBytes: Uint8Array, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toBase64(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

async function verifyYocoWebhook(auth: YocoAuth, headers: Record<string, unknown> | undefined, rawBody?: string): Promise<boolean | null> {
  if (!auth.webhookSecret || !rawBody) return null
  const id = String(headers?.['webhook-id'] ?? headers?.['Webhook-Id'] ?? '')
  const timestamp = String(headers?.['webhook-timestamp'] ?? headers?.['Webhook-Timestamp'] ?? '')
  const signatureHeader = String(headers?.['webhook-signature'] ?? headers?.['Webhook-Signature'] ?? '')
  if (!id || !timestamp || !signatureHeader) return null
  const encodedSecret = auth.webhookSecret.startsWith('whsec_') ? auth.webhookSecret.slice('whsec_'.length) : auth.webhookSecret
  const expected = await hmacSha256Base64RawKey(base64ToBytes(encodedSecret), `${id}.${timestamp}.${rawBody}`)
  return signatureHeader.split(' ').some((entry) => entry.replace(/^v\d+,/, '') === expected)
}

const createPaymentLink = createAction({
  name: 'create_payment_link',
  displayName: 'Create Payment Link',
  description: 'Create a Yoco payment link using the official Payment Links API.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Payment Link Body', description: 'Yoco /v1/payment_links request body.', required: true }),
    idempotency_key: Property.ShortText({ displayName: 'Idempotency Key', required: false }),
  },
  async run(context) {
    return yocoRequest(getAuth(context.auth), '/v1/payment_links/', 'POST', context.propsValue.body)
  },
})

const listPaymentLinks = createAction({
  name: 'list_payment_links',
  displayName: 'List Payment Links',
  description: 'List Yoco payment links with optional pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    return yocoRequest(getAuth(context.auth), '/v1/payment_links/', 'GET', undefined, clean(context.propsValue as Record<string, unknown>))
  },
})

const getPaymentLink = createAction({
  name: 'get_payment_link',
  displayName: 'Get Payment Link',
  description: 'Retrieve a Yoco payment link by ID.',
  requireAuth: true,
  props: { payment_link_id: Property.ShortText({ displayName: 'Payment Link ID', required: true }) },
  async run(context) {
    return yocoRequest(getAuth(context.auth), `/v1/payment_links/${encodeURIComponent(String(context.propsValue.payment_link_id))}`)
  },
})

const deletePaymentLink = createAction({
  name: 'delete_payment_link',
  displayName: 'Delete Payment Link',
  description: 'Delete a Yoco payment link by ID.',
  requireAuth: true,
  props: {
    payment_link_id: Property.ShortText({ displayName: 'Payment Link ID', required: true }),
    confirm_delete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { payment_link_id, confirm_delete } = context.propsValue as { payment_link_id: string; confirm_delete: boolean }
    if (confirm_delete !== true) throw new Error('Set confirm_delete to true to delete a Yoco payment link.')
    return yocoRequest(getAuth(context.auth), `/v1/payment_links/${encodeURIComponent(payment_link_id)}`, 'DELETE')
  },
})

function listAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `List Yoco ${displayName.toLowerCase()} records.`,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false }),
      cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    },
    async run(context) {
      return yocoRequest(getAuth(context.auth), path, 'GET', undefined, clean(context.propsValue as Record<string, unknown>))
    },
  })
}

function getAction(name: string, displayName: string, pathPrefix: string, idName: string) {
  return createAction({
    name,
    displayName,
    description: `Retrieve a Yoco ${displayName.toLowerCase()} record by ID.`,
    requireAuth: true,
    props: { [idName]: Property.ShortText({ displayName: displayName.replace('Get ', '') + ' ID', required: true }) },
    async run(context) {
      return yocoRequest(getAuth(context.auth), `${pathPrefix}/${encodeURIComponent(String((context.propsValue as Record<string, unknown>)[idName]))}`)
    },
  })
}

const createWebhookSubscription = createAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create a Yoco webhook subscription for selected event types.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Subscription Body', description: 'Yoco /v1/webhooks/subscriptions request body.', required: true }),
  },
  async run(context) {
    return yocoRequest(getAuth(context.auth), '/v1/webhooks/subscriptions/', 'POST', context.propsValue.body)
  },
})

const deleteWebhookSubscription = createAction({
  name: 'delete_webhook_subscription',
  displayName: 'Delete Webhook Subscription',
  description: 'Delete a Yoco webhook subscription.',
  requireAuth: true,
  props: {
    subscription_id: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    confirm_delete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { subscription_id, confirm_delete } = context.propsValue as { subscription_id: string; confirm_delete: boolean }
    if (confirm_delete !== true) throw new Error('Set confirm_delete to true to delete a Yoco webhook subscription.')
    return yocoRequest(getAuth(context.auth), `/v1/webhooks/subscriptions/${encodeURIComponent(subscription_id)}`, 'DELETE')
  },
})

const webhookEventReceived = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Yoco webhook events and verify Standard Webhooks signatures when a webhook secret is configured.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: { require_valid_signature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }) },
  sampleData: { type: 'payment.succeeded', data: { id: 'pay_123' }, _signature_verified: true },
  async onEnable(context) { await context.store.put('yocoWebhookUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('yocoWebhookUrl') },
  async run(context) {
    const verified = await verifyYocoWebhook(getAuth(context.auth), context.payload.headers as Record<string, unknown> | undefined, typeof context.payload.rawBody === 'string' ? context.payload.rawBody : undefined)
    if ((context.propsValue as { require_valid_signature?: boolean }).require_valid_signature && verified !== true) {
      throw new Error('Yoco webhook signature verification failed or raw body was unavailable.')
    }
    return [{ ...(context.payload.body as Record<string, unknown> ?? {}), _signature_verified: verified }]
  },
})

export const yoco = createPiece({
  displayName: 'Yoco',
  description: 'Manage Yoco payment links, payments, payouts, refunds, and signed webhook subscriptions.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/yoco.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Yoco secret API key. Add the webhook subscription secret to verify webhook deliveries.',
    props: {
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      webhookSecret: PieceAuth.SecretText({ displayName: 'Webhook Secret', required: false }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
    },
  }),
  actions: [
    createPaymentLink,
    listPaymentLinks,
    getPaymentLink,
    deletePaymentLink,
    listAction('list_payments', 'Payments', '/v1/payments/'),
    getAction('get_payment', 'Get Payment', '/v1/payments', 'payment_id'),
    listAction('list_refunds', 'Refunds', '/v1/refunds/'),
    getAction('get_refund', 'Get Refund', '/v1/refunds', 'refund_id'),
    listAction('list_payouts', 'Payouts', '/v1/payouts/'),
    getAction('get_payout', 'Get Payout', '/v1/payouts', 'payout_id'),
    createWebhookSubscription,
    deleteWebhookSubscription,
  ],
  triggers: [webhookEventReceived],
})
