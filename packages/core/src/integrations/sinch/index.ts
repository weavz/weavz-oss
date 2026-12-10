import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type SinchAuth = { servicePlanId: string; apiToken: string; region?: string }
type JsonObject = Record<string, unknown>

function authValue(auth: unknown) {
  return auth as SinchAuth
}

function baseUrl(auth: SinchAuth) {
  const region = auth.region?.trim() || 'us'
  return `https://${region}.sms.api.sinch.com/xms/v1/${encodeURIComponent(auth.servicePlanId)}`
}

function compact(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function sinchRequest(auth: SinchAuth, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Sinch SMS API error (${response.status}): ${text || response.statusText}`)
  return data
}

const sendSmsBatchAction = createAction({
  name: 'send_sms_batch',
  displayName: 'Send SMS Batch',
  description: 'Send an MT text SMS batch with one or more recipients.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'Sinch sender number or sender ID.', required: true }),
    to: Property.Array({ displayName: 'To', description: 'Recipient phone numbers.', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
    clientReference: Property.ShortText({ displayName: 'Client Reference', required: false }),
    deliveryReport: Property.StaticDropdown({
      displayName: 'Delivery Report',
      required: false,
      defaultValue: 'summary',
      options: { options: [{ label: 'None', value: 'none' }, { label: 'Summary', value: 'summary' }, { label: 'Full', value: 'full' }] },
    }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'Optional delivery callback URL for this batch.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { from: string; to: unknown[]; body: string; clientReference?: string; deliveryReport?: string; callbackUrl?: string }
    const recipients = Array.isArray(props.to) ? props.to.map(String).filter(Boolean) : []
    if (recipients.length === 0) throw new Error('At least one recipient is required.')
    return sinchRequest(authValue(context.auth), '/batches', 'POST', compact({
      from: props.from,
      to: recipients,
      body: props.body,
      type: 'mt_text',
      client_reference: props.clientReference,
      delivery_report: props.deliveryReport ?? 'summary',
      callback_url: props.callbackUrl,
    }))
  },
})

const getBatchAction = createAction({
  name: 'get_batch',
  displayName: 'Get Batch',
  description: 'Retrieve a Sinch SMS batch by ID.',
  requireAuth: true,
  props: {
    batchId: Property.ShortText({ displayName: 'Batch ID', required: true }),
  },
  async run(context) {
    const { batchId } = context.propsValue as unknown as { batchId: string }
    return sinchRequest(authValue(context.auth), `/batches/${encodeURIComponent(batchId)}`)
  },
})

const updateBatchAction = createAction({
  name: 'update_batch',
  displayName: 'Update Batch',
  description: 'Update a scheduled Sinch SMS batch before it is sent.',
  requireAuth: true,
  props: {
    batchId: Property.ShortText({ displayName: 'Batch ID', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: false }),
    sendAt: Property.ShortText({ displayName: 'Send At', description: 'Optional ISO date-time for scheduled sending.', required: false }),
    expireAt: Property.ShortText({ displayName: 'Expire At', description: 'Optional ISO date-time expiration.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { batchId: string; body?: string; sendAt?: string; expireAt?: string }
    return sinchRequest(authValue(context.auth), `/batches/${encodeURIComponent(props.batchId)}`, 'POST', compact({
      body: props.body,
      send_at: props.sendAt,
      expire_at: props.expireAt,
    }))
  },
})

const cancelBatchAction = createAction({
  name: 'cancel_batch',
  displayName: 'Cancel Batch',
  description: 'Cancel a scheduled Sinch SMS batch by exact batch ID. Requires confirmation.',
  requireAuth: true,
  props: {
    batchId: Property.ShortText({ displayName: 'Batch ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type CANCEL followed by the batch ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { batchId: string; confirm: string }
    const expected = `CANCEL ${props.batchId}`
    if (props.confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    return sinchRequest(authValue(context.auth), `/batches/${encodeURIComponent(props.batchId)}`, 'DELETE')
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Sinch SMS groups with bounded pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; pageSize?: number }
    return sinchRequest(authValue(context.auth), `/groups${query({ page: props.page ?? 0, page_size: props.pageSize ?? 25 })}`)
  },
})

const webhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Sinch inbound SMS or delivery report callbacks. Configure this URL in Sinch; signature verification is not performed by this trigger.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    type: Property.ShortText({ displayName: 'Type Filter', description: 'Optional exact type filter.', required: false }),
  },
  sampleData: { type: 'mo_text', id: 'message-id', from: '+15551234567', to: '+15557654321', body: 'Hello' },
  async onEnable(context) {
    await context.store.put('sinchWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('sinchWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { type?: string }
    const body = ((context.payload as { body?: unknown }).body ?? context.payload) as JsonObject
    if (props.type && String(body.type ?? '') !== props.type) return []
    return [body]
  },
})

export const sinch = createPiece({
  displayName: 'Sinch SMS',
  description: 'Sinch SMS API for SMS batches, lifecycle operations, groups, and callbacks.',
  logoUrl: 'https://weavz.io/integrations/sinch.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Sinch SMS Credentials',
    description: 'Service Plan ID and API token from the Sinch Build Dashboard.',
    required: true,
    props: {
      servicePlanId: Property.ShortText({ displayName: 'Service Plan ID', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      region: Property.ShortText({ displayName: 'Region Subdomain', description: 'Sinch SMS API region subdomain, for example us or eu.', required: false, defaultValue: 'us' }),
    },
  }),
  actions: [sendSmsBatchAction, getBatchAction, updateBatchAction, cancelBatchAction, listGroupsAction],
  triggers: [webhookTrigger],
})
