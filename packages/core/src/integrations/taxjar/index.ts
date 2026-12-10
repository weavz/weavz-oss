import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type TaxJarAuth = {
  apiKey: string
  environment?: 'production' | 'sandbox'
  apiVersion?: string
}

function getAuth(auth: unknown): TaxJarAuth {
  const value = customAuthPropsWithLegacySecret<TaxJarAuth>(auth, apiKey => ({ apiKey }), 'TaxJar authentication')
  if (!value.apiKey) throw new Error('TaxJar API key is required.')
  return value
}

function baseUrl(auth: TaxJarAuth): string {
  return auth.environment === 'sandbox' ? 'https://api.sandbox.taxjar.com/v2' : 'https://api.taxjar.com/v2'
}

async function taxJarRequest(authValue: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(auth.apiVersion ? { 'x-api-version': auth.apiVersion } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`TaxJar API error (${response.status}): ${text}`)
  return data
}

const addressProps = {
  country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code, for example US.', required: true }),
  zip: Property.ShortText({ displayName: 'ZIP/Postal Code', required: true }),
  state: Property.ShortText({ displayName: 'State/Region', required: false }),
  city: Property.ShortText({ displayName: 'City', required: false }),
  street: Property.ShortText({ displayName: 'Street', required: false }),
}

const calculateTaxAction = createAction({
  name: 'calculate_tax',
  displayName: 'Calculate Tax',
  description: 'Calculate sales tax for an order with explicit from/to addresses, amount, shipping, currency, nexus addresses, and line items.',
  requireAuth: true,
  props: {
    fromCountry: Property.ShortText({ displayName: 'From Country', required: false }),
    fromZip: Property.ShortText({ displayName: 'From ZIP/Postal Code', required: false }),
    fromState: Property.ShortText({ displayName: 'From State/Region', required: false }),
    fromCity: Property.ShortText({ displayName: 'From City', required: false }),
    fromStreet: Property.ShortText({ displayName: 'From Street', required: false }),
    toCountry: Property.ShortText({ displayName: 'To Country', required: true, defaultValue: 'US' }),
    toZip: Property.ShortText({ displayName: 'To ZIP/Postal Code', required: true }),
    toState: Property.ShortText({ displayName: 'To State/Region', required: false }),
    toCity: Property.ShortText({ displayName: 'To City', required: false }),
    toStreet: Property.ShortText({ displayName: 'To Street', required: false }),
    amount: Property.Number({ displayName: 'Order Amount', description: 'Order subtotal excluding shipping.', required: true }),
    shipping: Property.Number({ displayName: 'Shipping Amount', required: false, defaultValue: 0 }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO currency code where applicable.', required: false }),
    customerId: Property.ShortText({ displayName: 'Customer ID', required: false }),
    exemptionType: Property.ShortText({ displayName: 'Exemption Type', required: false }),
    nexusAddresses: Property.Json({ displayName: 'Nexus Addresses', description: 'Optional TaxJar nexus_addresses array.', required: false }),
    lineItems: Property.Json({ displayName: 'Line Items', description: 'Optional TaxJar line_items array with quantity, unit_price, discount, product_tax_code, and identifiers.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return taxJarRequest(context.auth, '/taxes', {
      method: 'POST',
      body: {
        from_country: props.fromCountry,
        from_zip: props.fromZip,
        from_state: props.fromState,
        from_city: props.fromCity,
        from_street: props.fromStreet,
        to_country: props.toCountry,
        to_zip: props.toZip,
        to_state: props.toState,
        to_city: props.toCity,
        to_street: props.toStreet,
        amount: props.amount,
        shipping: props.shipping,
        currency: props.currency,
        customer_id: props.customerId,
        exemption_type: props.exemptionType,
        nexus_addresses: props.nexusAddresses,
        line_items: props.lineItems,
      },
    })
  },
})

const getRatesForLocationAction = createAction({
  name: 'get_rates_for_location',
  displayName: 'Get Rates For Location',
  description: 'Get sales tax rates for a specific location.',
  requireAuth: true,
  props: addressProps,
  async run(context) {
    const props = context.propsValue as { country: string; zip: string; state?: string; city?: string; street?: string }
    const params = new URLSearchParams()
    params.set('country', props.country)
    if (props.state) params.set('state', props.state)
    if (props.city) params.set('city', props.city)
    if (props.street) params.set('street', props.street)
    return taxJarRequest(context.auth, `/rates/${encodeURIComponent(props.zip)}?${params}`)
  },
})

const validateAddressAction = createAction({
  name: 'validate_address',
  displayName: 'Validate Address',
  description: 'Validate and normalize an address through TaxJar.',
  requireAuth: true,
  props: addressProps,
  async run(context) {
    const props = context.propsValue as { country: string; zip: string; state?: string; city?: string; street?: string }
    return taxJarRequest(context.auth, '/addresses/validate', {
      method: 'POST',
      body: {
        country: props.country,
        zip: props.zip,
        state: props.state,
        city: props.city,
        street: props.street,
      },
    })
  },
})

const listCategoriesAction = createAction({
  name: 'list_categories',
  displayName: 'List Tax Categories',
  description: 'List TaxJar product tax categories.',
  requireAuth: true,
  props: {},
  async run(context) {
    return taxJarRequest(context.auth, '/categories')
  },
})

const createOrderTransactionAction = createAction({
  name: 'create_order_transaction',
  displayName: 'Create Order Transaction',
  description: 'Record an order transaction in TaxJar with explicit amount, shipping, sales tax, addresses, and line items.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    transactionDate: Property.ShortText({ displayName: 'Transaction Date', description: 'YYYY/MM/DD or ISO date.', required: true }),
    toCountry: Property.ShortText({ displayName: 'To Country', required: true, defaultValue: 'US' }),
    toZip: Property.ShortText({ displayName: 'To ZIP/Postal Code', required: true }),
    toState: Property.ShortText({ displayName: 'To State/Region', required: false }),
    toCity: Property.ShortText({ displayName: 'To City', required: false }),
    toStreet: Property.ShortText({ displayName: 'To Street', required: false }),
    amount: Property.Number({ displayName: 'Order Amount', required: true }),
    shipping: Property.Number({ displayName: 'Shipping Amount', required: false, defaultValue: 0 }),
    salesTax: Property.Number({ displayName: 'Sales Tax Amount', required: true }),
    lineItems: Property.Json({ displayName: 'Line Items', description: 'TaxJar transaction line_items array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return taxJarRequest(context.auth, '/transactions/orders', {
      method: 'POST',
      body: {
        transaction_id: props.transactionId,
        transaction_date: props.transactionDate,
        to_country: props.toCountry,
        to_zip: props.toZip,
        to_state: props.toState,
        to_city: props.toCity,
        to_street: props.toStreet,
        amount: props.amount,
        shipping: props.shipping,
        sales_tax: props.salesTax,
        line_items: props.lineItems,
      },
    })
  },
})

const getOrderTransactionAction = createAction({
  name: 'get_order_transaction',
  displayName: 'Get Order Transaction',
  description: 'Get a TaxJar order transaction by transaction ID.',
  requireAuth: true,
  props: { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { transactionId: string }
    return taxJarRequest(context.auth, `/transactions/orders/${encodeURIComponent(props.transactionId)}`)
  },
})

const deleteOrderTransactionAction = createAction({
  name: 'delete_order_transaction',
  displayName: 'Delete Order Transaction',
  description: 'Delete a TaxJar order transaction by precise transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { transactionId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Delete to true before deleting this transaction.')
    return taxJarRequest(context.auth, `/transactions/orders/${encodeURIComponent(props.transactionId)}`, { method: 'DELETE' })
  },
})

export const taxjar = createPiece({
  displayName: 'TaxJar',
  description: 'Sales tax calculations, rates, address validation, categories, and order transaction reporting.',
  logoUrl: 'https://weavz.io/integrations/taxjar.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'TaxJar API Key',
    description: 'TaxJar API key. Sandbox is optional for test accounts.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
      apiVersion: Property.ShortText({ displayName: 'API Version Header', description: 'Optional x-api-version value, for example 2022-01-24.', required: false }),
    },
  }),
  actions: [
    calculateTaxAction,
    getRatesForLocationAction,
    validateAddressAction,
    listCategoriesAction,
    createOrderTransactionAction,
    getOrderTransactionAction,
    deleteOrderTransactionAction,
  ],
  triggers: [],
})
