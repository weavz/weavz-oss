import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type PayTabsAuth = {
  serverKey: string
  profileId: string
  region?: string
}

const REGION_DOMAINS: Record<string, string> = {
  ksa: 'https://secure.paytabs.sa',
  uae: 'https://secure.paytabs.com',
  egypt: 'https://secure-egypt.paytabs.com',
  oman: 'https://secure-oman.paytabs.com',
  jordan: 'https://secure-jordan.paytabs.com',
  kuwait: 'https://secure-kuwait.paytabs.com',
  iraq: 'https://secure-iraq.paytabs.com',
  morocco: 'https://secure-morocco.paytabs.com',
  qatar: 'https://secure-doha.paytabs.com',
  global: 'https://secure-global.paytabs.com',
}

function getAuth(auth: unknown): PayTabsAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: PayTabsAuth }).props : auth as PayTabsAuth | undefined
  if (!value?.serverKey || !value.profileId) throw new Error('PayTabs server key and profile ID are required.')
  return value
}

function baseUrl(auth: PayTabsAuth): string {
  return REGION_DOMAINS[auth.region ?? 'global'] ?? REGION_DOMAINS.global
}

function clean(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    result[key] = value
  }
  return result
}

async function paytabsRequest(auth: PayTabsAuth, path: string, body: Record<string, unknown>) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      'Authorization': auth.serverKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ profile_id: auth.profileId, ...body }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`PayTabs API error (${response.status}): ${text}`)
  return data
}

const customerDetails = Property.Json({
  displayName: 'Customer Details',
  description: 'PayTabs customer_details object. Include name, email, phone, address, city, state, country, and zip where required.',
  required: false,
})

const createPayment = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a hosted PayTabs sale or authorization transaction.',
  requireAuth: true,
  props: {
    tran_type: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'sale',
      options: { options: [{ label: 'Sale', value: 'sale' }, { label: 'Authorization', value: 'auth' }] },
    }),
    tran_class: Property.StaticDropdown({
      displayName: 'Transaction Class',
      required: true,
      defaultValue: 'ecom',
      options: { options: [{ label: 'Ecommerce', value: 'ecom' }, { label: 'Recurring', value: 'recurring' }, { label: 'MOTO', value: 'moto' }] },
    }),
    cart_id: Property.ShortText({ displayName: 'Cart ID', description: 'Unique merchant cart/order ID.', required: true }),
    cart_description: Property.ShortText({ displayName: 'Cart Description', required: true }),
    cart_currency: Property.ShortText({ displayName: 'Cart Currency', required: true }),
    cart_amount: Property.Number({ displayName: 'Cart Amount', required: true }),
    return: Property.ShortText({ displayName: 'Return URL', required: true }),
    callback: Property.ShortText({ displayName: 'Callback URL', required: false }),
    customer_details: customerDetails,
    user_defined: Property.Json({ displayName: 'User Defined Fields', required: false }),
  },
  async run(context) {
    return paytabsRequest(getAuth(context.auth), '/payment/request', clean(context.propsValue as Record<string, unknown>))
  },
})

const queryTransaction = createAction({
  name: 'query_transaction',
  displayName: 'Query Transaction',
  description: 'Query a PayTabs transaction by transaction reference or cart ID.',
  requireAuth: true,
  props: {
    tran_ref: Property.ShortText({ displayName: 'Transaction Reference', required: false }),
    cart_id: Property.ShortText({ displayName: 'Cart ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { tran_ref?: string; cart_id?: string }
    if ((props.tran_ref && props.cart_id) || (!props.tran_ref && !props.cart_id)) {
      throw new Error('Provide exactly one of tran_ref or cart_id.')
    }
    return paytabsRequest(getAuth(context.auth), '/payment/query', clean(props as Record<string, unknown>))
  },
})

function followUpAction(name: string, displayName: string, tranType: 'capture' | 'void' | 'refund') {
  return createAction({
    name,
    displayName,
    description: `${displayName} a PayTabs transaction using the original transaction reference.`,
    requireAuth: true,
    props: {
      tran_ref: Property.ShortText({ displayName: 'Original Transaction Reference', required: true }),
      cart_id: Property.ShortText({ displayName: 'Cart ID', required: true }),
      cart_description: Property.ShortText({ displayName: 'Cart Description', required: true }),
      cart_currency: Property.ShortText({ displayName: 'Cart Currency', required: true }),
      cart_amount: Property.Number({ displayName: 'Amount', required: true }),
      confirm_funds_movement: Property.Checkbox({ displayName: 'Confirm Funds Movement', required: true, defaultValue: false }),
    },
    async run(context) {
      const { confirm_funds_movement, ...props } = context.propsValue as Record<string, unknown>
      if (confirm_funds_movement !== true) throw new Error(`Set confirm_funds_movement to true to ${tranType} a PayTabs transaction.`)
      return paytabsRequest(getAuth(context.auth), '/payment/request', clean({
        ...props,
        tran_type: tranType,
        tran_class: 'ecom',
      }))
    },
  })
}

const createInvoice = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a PayTabs invoice payment request.',
  requireAuth: true,
  props: {
    cart_id: Property.ShortText({ displayName: 'Cart ID', required: true }),
    cart_description: Property.ShortText({ displayName: 'Cart Description', required: true }),
    cart_currency: Property.ShortText({ displayName: 'Cart Currency', required: true }),
    cart_amount: Property.Number({ displayName: 'Cart Amount', required: true }),
    customer_details: customerDetails,
    invoice: Property.Json({ displayName: 'Invoice Object', description: 'Optional PayTabs invoice object.', required: false }),
  },
  async run(context) {
    return paytabsRequest(getAuth(context.auth), '/payment/request', clean({
      ...context.propsValue as Record<string, unknown>,
      tran_type: 'sale',
      tran_class: 'ecom',
    }))
  },
})

export const paytabs = createPiece({
  displayName: 'PayTabs',
  description: 'Create PayTabs hosted payments and invoices, query transactions, and perform capture, void, and refund follow-up operations.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/paytabs.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    required: true,
    description: 'PayTabs PT2 API server key, profile ID, and region endpoint.',
    props: {
      serverKey: PieceAuth.SecretText({ displayName: 'Server Key', required: true }),
      profileId: PieceAuth.SecretText({ displayName: 'Profile ID', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: true,
        defaultValue: 'global',
        options: { options: [
          { label: 'Global', value: 'global' },
          { label: 'Saudi Arabia', value: 'ksa' },
          { label: 'UAE', value: 'uae' },
          { label: 'Egypt', value: 'egypt' },
          { label: 'Oman', value: 'oman' },
          { label: 'Jordan', value: 'jordan' },
          { label: 'Kuwait', value: 'kuwait' },
          { label: 'Iraq', value: 'iraq' },
          { label: 'Morocco', value: 'morocco' },
          { label: 'Qatar', value: 'qatar' },
        ] },
      }),
    },
  }),
  actions: [
    createPayment,
    createInvoice,
    queryTransaction,
    followUpAction('capture_transaction', 'Capture Transaction', 'capture'),
    followUpAction('void_transaction', 'Void Transaction', 'void'),
    followUpAction('refund_transaction', 'Refund Transaction', 'refund'),
  ],
  triggers: [],
})
