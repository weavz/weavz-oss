import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type QuadernoAuth = {
  accountName: string
  apiKey: string
  environment?: 'production' | 'sandbox'
}

const API_VERSION = '20241028'

function getAuth(auth: unknown): QuadernoAuth {
  const value = customAuthProps<QuadernoAuth>(auth, 'Quaderno authentication')
  if (!value.accountName) throw new Error('Quaderno account name is required.')
  if (!value.apiKey) throw new Error('Quaderno API key is required.')
  return value
}

function baseUrl(auth: QuadernoAuth): string {
  const subdomain = encodeURIComponent(auth.accountName.trim())
  return auth.environment === 'sandbox' ? `https://${subdomain}.sandbox-quadernoapp.com/api` : `https://${subdomain}.quadernoapp.com/api`
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function quadernoRequest(authValue: unknown, path: string, options: { method?: string; body?: JsonObject; query?: JsonObject } = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`${baseUrl(auth)}${path}${query(options.query ?? {})}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${auth.apiKey}:x`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Quaderno-Version': API_VERSION,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Quaderno API error (${response.status}): ${text || response.statusText}`)
  return data
}

const pingAction = createAction({
  name: 'ping',
  displayName: 'Ping',
  description: 'Check Quaderno API connectivity.',
  requireAuth: true,
  props: {},
  async run(context) {
    return quadernoRequest(context.auth, '/ping')
  },
})

const calculateTaxRateAction = createAction({
  name: 'calculate_tax_rate',
  displayName: 'Calculate Tax Rate',
  description: 'Calculate a tax rate using Quaderno tax evidence fields.',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', description: 'ISO country code.', required: true }),
    postalCode: Property.ShortText({ displayName: 'Postal Code', required: false }),
    region: Property.ShortText({ displayName: 'Region', required: false }),
    taxId: Property.ShortText({ displayName: 'Tax ID', required: false }),
    taxCode: Property.ShortText({ displayName: 'Tax Code', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return quadernoRequest(context.auth, '/tax_rates/calculate', {
      query: { country: props.country, postal_code: props.postalCode, region: props.region, tax_id: props.taxId, tax_code: props.taxCode },
    })
  },
})

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create a Quaderno transaction for tax compliance evidence and reporting.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Transaction Body', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Creation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonObject; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Creation must be checked before creating a transaction.')
    return quadernoRequest(context.auth, '/transactions', { method: 'POST', body: props.body })
  },
})

function listAction(resource: string, displayName: string, description: string) {
  return createAction({
    name: `list_${resource}`,
    displayName,
    description,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false }),
      perPage: Property.Number({ displayName: 'Per Page', required: false }),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return quadernoRequest(context.auth, `/${resource}`, { query: { page: props.page, per_page: props.perPage } })
    },
  })
}

function createResourceAction(resource: string, singular: string, displayName: string) {
  return createAction({
    name: `create_${singular}`,
    displayName,
    description: `Create a Quaderno ${singular.replace(/_/g, ' ')}.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { body: JsonObject }
      return quadernoRequest(context.auth, `/${resource}`, { method: 'POST', body: props.body })
    },
  })
}

function getResourceAction(resource: string, singular: string, displayName: string) {
  return createAction({
    name: `get_${singular}`,
    displayName,
    description: `Retrieve a Quaderno ${singular.replace(/_/g, ' ')}.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string }
      return quadernoRequest(context.auth, `/${resource}/${encodeURIComponent(props.id)}`)
    },
  })
}

const voidCreditAction = createAction({
  name: 'void_credit',
  displayName: 'Void Credit',
  description: 'Void a Quaderno credit note.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Credit ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Void', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { id: string; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Void must be checked before voiding a credit.')
    return quadernoRequest(context.auth, `/credits/${encodeURIComponent(props.id)}/void`, { method: 'PUT' })
  },
})

const createWebhookAction = createResourceAction('webhooks', 'webhook', 'Create Webhook')
const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Quaderno webhook.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { id: string; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Delete must be checked before deleting a webhook.')
    return quadernoRequest(context.auth, `/webhooks/${encodeURIComponent(props.id)}`, { method: 'DELETE' })
  },
})

export const quaderno = createPiece({
  displayName: 'Quaderno',
  description: 'Tax calculation, tax evidence, contacts, products, invoices, credits, and webhook management through Quaderno API.',
  logoUrl: 'https://weavz.io/integrations/quaderno.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    description: 'Use a Quaderno account name and API key. Calls use HTTP Basic auth with API version 20241028.',
    required: true,
    props: {
      accountName: Property.ShortText({ displayName: 'Account Name', description: 'The account subdomain before .quadernoapp.com.', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Sandbox', value: 'sandbox' },
          ],
        },
      }),
    },
  }),
  actions: [
    pingAction,
    calculateTaxRateAction,
    createTransactionAction,
    listAction('contacts', 'List Contacts', 'List Quaderno contacts.'),
    createResourceAction('contacts', 'contact', 'Create Contact'),
    getResourceAction('contacts', 'contact', 'Get Contact'),
    listAction('products', 'List Products', 'List Quaderno products.'),
    createResourceAction('products', 'product', 'Create Product'),
    getResourceAction('products', 'product', 'Get Product'),
    listAction('invoices', 'List Invoices', 'List Quaderno invoices.'),
    createResourceAction('invoices', 'invoice', 'Create Invoice'),
    getResourceAction('invoices', 'invoice', 'Get Invoice'),
    listAction('credits', 'List Credits', 'List Quaderno credit notes.'),
    createResourceAction('credits', 'credit', 'Create Credit'),
    getResourceAction('credits', 'credit', 'Get Credit'),
    voidCreditAction,
    listAction('webhooks', 'List Webhooks', 'List Quaderno webhooks.'),
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [],
})
