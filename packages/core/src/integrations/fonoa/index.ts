import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type FonoaAuth = {
  subscriptionKey: string
  environment?: 'production' | 'sandbox' | 'demo'
}

function getAuth(auth: unknown): FonoaAuth {
  const value = customAuthProps<FonoaAuth>(auth, 'Fonoa authentication')
  if (!value.subscriptionKey) throw new Error('Fonoa subscription key is required.')
  return value
}

function baseUrl(auth: FonoaAuth): string {
  if (auth.environment === 'sandbox') return 'https://sandbox.fonoa.com'
  if (auth.environment === 'demo') return 'https://api-demo.fonoa.com'
  return 'https://api.fonoa.com'
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

async function fonoaRequest(authValue: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Ocp-Apim-Subscription-Key': auth.subscriptionKey,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Fonoa API error (${response.status}): ${text || response.statusText}`)
  return data
}

const requestTinValidationAction = createAction({
  name: 'request_tin_validation',
  displayName: 'Request TIN Validation',
  description: 'Request a Fonoa Lookup v2 tax identifier validation for a country and TIN.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'ISO 3166-1 alpha-2 country code.', required: true }),
    tin: Property.ShortText({ displayName: 'Tax Identifier', required: true }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    preferCachedResult: Property.Checkbox({ displayName: 'Prefer Cached Result', required: false, defaultValue: true }),
    additionalParameters: Property.Json({ displayName: 'Additional Parameters', description: 'Optional official Fonoa lookup parameters for this country.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return fonoaRequest(context.auth, '/lookup/v2/single-validations', {
      method: 'POST',
      body: clean({
        country_iso_code: props.countryCode,
        tin: props.tin,
        external_id: props.externalId,
        prefer_cached_result: props.preferCachedResult,
        additional_parameters: props.additionalParameters,
      }),
    })
  },
})

const getTinValidationAction = createAction({
  name: 'get_tin_validation',
  displayName: 'Get TIN Validation',
  description: 'Retrieve a Fonoa Lookup v2 validation result by validation ID.',
  requireAuth: true,
  props: {
    validationId: Property.ShortText({ displayName: 'Validation ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { validationId: string }
    return fonoaRequest(context.auth, `/lookup/v2/single-validations/${encodeURIComponent(props.validationId)}`)
  },
})

const requestTinSearchAction = createAction({
  name: 'request_tin_search',
  displayName: 'Request TIN Search',
  description: 'Request a Fonoa tax identifier search when the full TIN is not already known.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', required: true }),
    searchData: Property.Json({ displayName: 'Search Data', description: 'Official Fonoa single-search request fields for the selected country.', required: true }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return fonoaRequest(context.auth, '/lookup/v2/single-searches', {
      method: 'POST',
      body: clean({
        country_iso_code: props.countryCode,
        external_id: props.externalId,
        ...(typeof props.searchData === 'object' && props.searchData ? (props.searchData as JsonObject) : {}),
      }),
    })
  },
})

const calculateTaxAction = createAction({
  name: 'calculate_tax',
  displayName: 'Calculate Tax',
  description: 'Calculate indirect tax with the Fonoa Tax v2 calculation API.',
  requireAuth: true,
  props: {
    supplier: Property.Json({ displayName: 'Supplier', required: true }),
    customer: Property.Json({ displayName: 'Customer', required: true }),
    transaction: Property.Json({ displayName: 'Transaction', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return fonoaRequest(context.auth, '/tax/v2/calculations', {
      method: 'POST',
      body: {
        supplier: props.supplier,
        customer: props.customer,
        transaction: props.transaction,
      },
    })
  },
})

const submitTransactionAction = createAction({
  name: 'submit_transaction',
  displayName: 'Submit Transaction',
  description: 'Submit a transaction for Fonoa digital reporting or e-invoicing workflows.',
  requireAuth: true,
  props: {
    transaction: Property.Json({ displayName: 'Transaction Body', description: 'Official Fonoa /v1/transactions payload.', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Submission', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { transaction: JsonObject; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Submission must be checked before submitting a transaction.')
    return fonoaRequest(context.auth, '/v1/transactions', { method: 'POST', body: props.transaction })
  },
})

const getTransactionOperationAction = createAction({
  name: 'get_transaction_operation',
  displayName: 'Get Transaction Operation',
  description: 'Retrieve a Fonoa transaction operation by operation ID.',
  requireAuth: true,
  props: {
    operationId: Property.ShortText({ displayName: 'Operation ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { operationId: string }
    return fonoaRequest(context.auth, `/v1/transactions/${encodeURIComponent(props.operationId)}`)
  },
})

const cancelTransactionAction = createAction({
  name: 'cancel_transaction',
  displayName: 'Cancel Transaction',
  description: 'Request cancellation for a reported Fonoa transaction.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    body: Property.Json({ displayName: 'Cancellation Body', description: 'Optional provider-supported cancellation fields.', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { transactionId: string; body?: JsonObject; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Cancellation must be checked before cancelling a transaction.')
    return fonoaRequest(context.auth, `/v1/transactions/${encodeURIComponent(props.transactionId)}/cancellation`, {
      method: 'POST',
      body: props.body ?? {},
    })
  },
})

export const fonoa = createPiece({
  displayName: 'Fonoa',
  description: 'Tax ID lookup, tax calculation, and digital reporting/e-invoicing workflows via Fonoa APIs.',
  logoUrl: 'https://weavz.io/integrations/fonoa.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    description: 'Use a Fonoa subscription key. The key is sent as Ocp-Apim-Subscription-Key.',
    required: true,
    props: {
      subscriptionKey: PieceAuth.SecretText({ displayName: 'Subscription Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Demo', value: 'demo' },
          ],
        },
      }),
    },
  }),
  actions: [
    requestTinValidationAction,
    getTinValidationAction,
    requestTinSearchAction,
    calculateTaxAction,
    submitTransactionAction,
    getTransactionOperationAction,
    cancelTransactionAction,
  ],
  triggers: [],
})
