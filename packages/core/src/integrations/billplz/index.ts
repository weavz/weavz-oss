import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type BillplzAuth = {
  apiKey: string
  xSignatureKey?: string
  environment?: string
}

function getAuth(auth: unknown): BillplzAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: BillplzAuth }).props : auth as BillplzAuth | undefined
  if (!value?.apiKey) throw new Error('Billplz API key is required.')
  return value
}

function baseUrl(auth: BillplzAuth): string {
  return auth.environment === 'sandbox' ? 'https://www.billplz-sandbox.com/api' : 'https://www.billplz.com/api'
}

function basicAuth(apiKey: string): string {
  return `Basic ${btoa(`${apiKey}:`)}`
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

async function billplzRequest(auth: BillplzAuth, path: string, method = 'GET', body?: Record<string, unknown>, query?: Record<string, unknown>) {
  const encodedBody = new URLSearchParams()
  if (body !== undefined && method !== 'GET') {
    for (const [key, value] of Object.entries(clean(body))) encodedBody.set(key, String(value))
  }
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, query)}`, {
    method,
    headers: {
      'Authorization': basicAuth(auth.apiKey),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    ...(body !== undefined && method !== 'GET' ? { body: encodedBody } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Billplz API error (${response.status}): ${text}`)
  return data
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

async function verifyBillplzSignature(auth: BillplzAuth, body: Record<string, unknown>): Promise<boolean | null> {
  if (!auth.xSignatureKey) return null
  const received = String(body.x_signature ?? body.signature ?? '')
  if (!received) return null
  const canonical = Object.entries(body)
    .filter(([key, value]) => key !== 'x_signature' && key !== 'signature' && value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}${String(value)}`)
    .join('|')
  return await hmacSha256Hex(auth.xSignatureKey, canonical) === received
}

const createCollection = createAction({
  name: 'create_collection',
  displayName: 'Create Collection',
  description: 'Create a Billplz collection for grouping bills.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    split_payment_email: Property.ShortText({ displayName: 'Split Payment Email', required: false }),
    split_payment_fixed_cut: Property.Number({ displayName: 'Split Payment Fixed Cut', required: false }),
    split_payment_variable_cut: Property.Number({ displayName: 'Split Payment Variable Cut', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return billplzRequest(getAuth(context.auth), '/v3/collections', 'POST', {
      title: props.title,
      'split_payment[email]': props.split_payment_email,
      'split_payment[fixed_cut]': props.split_payment_fixed_cut,
      'split_payment[variable_cut]': props.split_payment_variable_cut,
    })
  },
})

const getCollection = createAction({
  name: 'get_collection',
  displayName: 'Get Collection',
  description: 'Retrieve a Billplz collection by ID.',
  requireAuth: true,
  props: { collection_id: Property.ShortText({ displayName: 'Collection ID', required: true }) },
  async run(context) {
    return billplzRequest(getAuth(context.auth), `/v3/collections/${encodeURIComponent(String(context.propsValue.collection_id))}`)
  },
})

const createBill = createAction({
  name: 'create_bill',
  displayName: 'Create Bill',
  description: 'Create a Billplz bill/payment request.',
  requireAuth: true,
  props: {
    collection_id: Property.ShortText({ displayName: 'Collection ID', required: true }),
    email: Property.ShortText({ displayName: 'Customer Email', required: false }),
    mobile: Property.ShortText({ displayName: 'Customer Mobile', required: false }),
    name: Property.ShortText({ displayName: 'Customer Name', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in the smallest currency unit.', required: true }),
    callback_url: Property.ShortText({ displayName: 'Callback URL', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    redirect_url: Property.ShortText({ displayName: 'Redirect URL', required: false }),
    reference_1_label: Property.ShortText({ displayName: 'Reference 1 Label', required: false }),
    reference_1: Property.ShortText({ displayName: 'Reference 1', required: false }),
    deliver: Property.Checkbox({ displayName: 'Deliver Notification', required: false, defaultValue: false }),
  },
  async run(context) {
    return billplzRequest(getAuth(context.auth), '/v3/bills', 'POST', context.propsValue as Record<string, unknown>)
  },
})

const getBill = createAction({
  name: 'get_bill',
  displayName: 'Get Bill',
  description: 'Retrieve a Billplz bill by ID.',
  requireAuth: true,
  props: { bill_id: Property.ShortText({ displayName: 'Bill ID', required: true }) },
  async run(context) {
    return billplzRequest(getAuth(context.auth), `/v3/bills/${encodeURIComponent(String(context.propsValue.bill_id))}`)
  },
})

const deleteBill = createAction({
  name: 'delete_bill',
  displayName: 'Delete Bill',
  description: 'Delete a Billplz bill.',
  requireAuth: true,
  props: {
    bill_id: Property.ShortText({ displayName: 'Bill ID', required: true }),
    confirm_delete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { bill_id, confirm_delete } = context.propsValue as { bill_id: string; confirm_delete: boolean }
    if (confirm_delete !== true) throw new Error('Set confirm_delete to true to delete a Billplz bill.')
    return billplzRequest(getAuth(context.auth), `/v3/bills/${encodeURIComponent(bill_id)}`, 'DELETE')
  },
})

const billCallbackReceived = createTrigger({
  name: 'bill_callback_received',
  displayName: 'Bill Callback Received',
  description: 'Receive Billplz bill callback payloads and verify x_signature when the signature key is configured.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: { require_valid_signature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }) },
  sampleData: { id: 'W_79pJDk', paid: true, state: 'paid', amount: '200', _signature_verified: true },
  async onEnable(context) { await context.store.put('billplzCallbackUrl', context.webhookUrl) },
  async onDisable(context) { await context.store.delete('billplzCallbackUrl') },
  async run(context) {
    const body = context.payload.body as Record<string, unknown> ?? {}
    const verified = await verifyBillplzSignature(getAuth(context.auth), body)
    if ((context.propsValue as { require_valid_signature?: boolean }).require_valid_signature && verified !== true) {
      throw new Error('Billplz callback signature verification failed or signature key was not configured.')
    }
    return [{ ...body, _signature_verified: verified }]
  },
})

export const billplz = createPiece({
  displayName: 'Billplz',
  description: 'Create Billplz collections and bill payment links, retrieve payment state, delete bills, and receive signed callbacks.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/billplz.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'Billplz API secret key. Add the X Signature key to verify bill callbacks.',
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Secret Key', required: true }),
      xSignatureKey: PieceAuth.SecretText({ displayName: 'X Signature Key', required: false }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
    },
  }),
  actions: [createCollection, getCollection, createBill, getBill, deleteBill],
  triggers: [billCallbackReceived],
})
