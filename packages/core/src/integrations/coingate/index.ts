import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type CoinGateAuth = {
  apiToken: string
  environment?: 'production' | 'sandbox' | 'custom'
  baseUrl?: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    body[key] = value
  }
  return body
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(values?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function baseUrl(auth: CoinGateAuth): string {
  if (auth.environment === 'custom' && auth.baseUrl?.trim()) return normalizePublicHttpsServiceUrl(auth.baseUrl, 'CoinGate custom base URL')
  if (auth.environment === 'sandbox') return 'https://api-sandbox.coingate.com/api/v2'
  return 'https://api.coingate.com/api/v2'
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function coingateRequest(auth: CoinGateAuth, path: string, method = 'GET', body?: JsonObject, query?: JsonObject, form = false): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Token ${auth.apiToken}`,
  }
  let bodyValue: string | URLSearchParams | undefined
  if (body && method !== 'GET') {
    if (form) {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(body)) {
        if (hasValue(value)) params.set(key, String(value))
      }
      bodyValue = params
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
    } else {
      bodyValue = JSON.stringify(body)
      headers['Content-Type'] = 'application/json'
    }
  }
  const response = await fetch(`${baseUrl(auth)}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyValue ? { body: bodyValue } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`CoinGate API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

function authFrom(contextAuth: unknown): CoinGateAuth {
  return customAuthProps<CoinGateAuth>(contextAuth, 'CoinGate authentication')
}

const createOrderAction = createAction({
  name: 'create_order',
  displayName: 'Create Order',
  description: 'Create a CoinGate crypto payment order and hosted invoice URL.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Merchant Order ID', required: false }),
    priceAmount: Property.ShortText({ displayName: 'Price Amount', required: true }),
    priceCurrency: Property.ShortText({ displayName: 'Price Currency', required: true, defaultValue: 'USD' }),
    receiveCurrency: Property.ShortText({ displayName: 'Receive Currency', description: 'Use DO_NOT_CONVERT to keep original payment currency.', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    cancelUrl: Property.ShortText({ displayName: 'Cancel URL', required: false }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    token: Property.ShortText({ displayName: 'Callback Token', description: 'Custom token CoinGate returns in callbacks for validation.', required: false }),
    shopper: Property.Json({ displayName: 'Shopper', description: 'Optional shopper object for checkout and Travel Rule prefill.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Order Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      orderId?: string
      priceAmount: string
      priceCurrency: string
      receiveCurrency?: string
      title: string
      description: string
      callbackUrl?: string
      cancelUrl?: string
      successUrl?: string
      token?: string
      shopper?: unknown
      additionalBody?: unknown
    }
    return coingateRequest(authFrom(context.auth), '/orders', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Order Fields') ?? {}),
      order_id: props.orderId,
      price_amount: props.priceAmount,
      price_currency: props.priceCurrency,
      receive_currency: props.receiveCurrency,
      title: props.title,
      description: props.description,
      callback_url: props.callbackUrl,
      cancel_url: props.cancelUrl,
      success_url: props.successUrl,
      token: props.token,
      shopper: jsonObject(props.shopper, 'Shopper'),
    }))
  },
})

const listOrdersAction = createAction({
  name: 'list_orders',
  displayName: 'List Orders',
  description: 'List CoinGate orders with status, date, and pagination filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'created_at_desc',
      options: {
        options: [
          { label: 'Created At Desc', value: 'created_at_desc' },
          { label: 'Created At Asc', value: 'created_at_asc' },
        ],
      },
    }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    createdAtFrom: Property.ShortText({ displayName: 'Created At From', required: false }),
    createdAtTo: Property.ShortText({ displayName: 'Created At To', required: false }),
    paidAtFrom: Property.ShortText({ displayName: 'Paid At From', required: false }),
    paidAtTo: Property.ShortText({ displayName: 'Paid At To', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      page?: number
      perPage?: number
      sort?: string
      status?: string
      createdAtFrom?: string
      createdAtTo?: string
      paidAtFrom?: string
      paidAtTo?: string
    }
    return coingateRequest(authFrom(context.auth), '/orders', 'GET', undefined, cleanObject({
      page: props.page,
      per_page: props.perPage,
      sort: props.sort,
      status: props.status,
      'created_at[from]': props.createdAtFrom,
      'created_at[to]': props.createdAtTo,
      'paid_at[from]': props.paidAtFrom,
      'paid_at[to]': props.paidAtTo,
    }))
  },
})

const getOrderAction = createAction({
  name: 'get_order',
  displayName: 'Get Order',
  description: 'Retrieve a CoinGate order by ID.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orderId: string }
    return coingateRequest(authFrom(context.auth), `/orders/${encodeURIComponent(props.orderId)}`)
  },
})

const createOrderRefundAction = createAction({
  name: 'create_order_refund',
  displayName: 'Create Order Refund',
  description: 'Create a CoinGate merchant refund for an order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    address: Property.ShortText({ displayName: 'Refund Address', required: true }),
    addressMemo: Property.ShortText({ displayName: 'Address Memo', required: false }),
    currencyId: Property.Number({ displayName: 'Refund Currency ID', required: true }),
    platformId: Property.Number({ displayName: 'Platform ID', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: true }),
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    ledgerAccountId: Property.ShortText({ displayName: 'Ledger Account ID', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    skipUserAddressConfirmation: Property.Checkbox({ displayName: 'Skip User Address Confirmation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      orderId: string
      amount: string
      address: string
      addressMemo?: string
      currencyId: number
      platformId: number
      reason: string
      email: string
      ledgerAccountId: string
      callbackUrl?: string
      skipUserAddressConfirmation?: boolean
    }
    return coingateRequest(authFrom(context.auth), `/orders/${encodeURIComponent(props.orderId)}/refunds`, 'POST', cleanObject({
      amount: props.amount,
      address: props.address,
      address_memo: props.addressMemo,
      currency_id: props.currencyId,
      platform_id: props.platformId,
      reason: props.reason,
      email: props.email,
      ledger_account_id: props.ledgerAccountId,
      callback_url: props.callbackUrl,
      skip_user_address_confirmation: props.skipUserAddressConfirmation,
    }), undefined, true)
  },
})

const listOrderRefundsAction = createAction({
  name: 'list_order_refunds',
  displayName: 'List Order Refunds',
  description: 'List refunds for a CoinGate order.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orderId: string; page?: number; perPage?: number }
    return coingateRequest(authFrom(context.auth), `/orders/${encodeURIComponent(props.orderId)}/refunds`, 'GET', undefined, {
      page: props.page,
      per_page: props.perPage,
    })
  },
})

const getOrderRefundAction = createAction({
  name: 'get_order_refund',
  displayName: 'Get Order Refund',
  description: 'Retrieve a specific CoinGate order refund.',
  requireAuth: true,
  props: {
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    refundId: Property.ShortText({ displayName: 'Refund ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orderId: string; refundId: string }
    return coingateRequest(authFrom(context.auth), `/orders/${encodeURIComponent(props.orderId)}/refunds/${encodeURIComponent(props.refundId)}`)
  },
})

const listLedgerAccountsAction = createAction({
  name: 'list_ledger_accounts',
  displayName: 'List Ledger Accounts',
  description: 'List CoinGate ledger accounts and balances.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return coingateRequest(authFrom(context.auth), '/ledger/accounts', 'GET', undefined, {
      page: props.page,
      per_page: props.perPage,
    })
  },
})

const getLedgerAccountAction = createAction({
  name: 'get_ledger_account',
  displayName: 'Get Ledger Account',
  description: 'Retrieve a CoinGate ledger account by ID.',
  requireAuth: true,
  props: {
    ledgerAccountId: Property.ShortText({ displayName: 'Ledger Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { ledgerAccountId: string }
    return coingateRequest(authFrom(context.auth), `/ledger/accounts/${encodeURIComponent(props.ledgerAccountId)}`)
  },
})

const createConversionAction = createAction({
  name: 'create_conversion',
  displayName: 'Create Conversion',
  description: 'Create a CoinGate ledger balance conversion.',
  requireAuth: true,
  props: {
    ledgerAccountId: Property.ShortText({ displayName: 'Ledger Account ID', required: true }),
    quoteCurrencyId: Property.Number({ displayName: 'Quote Currency ID', required: true }),
    baseAmount: Property.ShortText({ displayName: 'Base Amount', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { ledgerAccountId: string; quoteCurrencyId: number; baseAmount: string }
    return coingateRequest(authFrom(context.auth), '/ledger/conversions', 'POST', {
      ledger_account_id: props.ledgerAccountId,
      quote_currency_id: props.quoteCurrencyId,
      base_amount: props.baseAmount,
    }, undefined, true)
  },
})

const confirmConversionAction = createAction({
  name: 'confirm_conversion',
  displayName: 'Confirm Conversion',
  description: 'Confirm a CoinGate ledger conversion.',
  requireAuth: true,
  props: {
    conversionId: Property.ShortText({ displayName: 'Conversion ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversionId: string }
    return coingateRequest(authFrom(context.auth), `/ledger/conversions/${encodeURIComponent(props.conversionId)}/confirm`, 'PATCH', {})
  },
})

const cancelConversionAction = createAction({
  name: 'cancel_conversion',
  displayName: 'Cancel Conversion',
  description: 'Cancel a CoinGate ledger conversion.',
  requireAuth: true,
  props: {
    conversionId: Property.ShortText({ displayName: 'Conversion ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { conversionId: string }
    return coingateRequest(authFrom(context.auth), `/ledger/conversions/${encodeURIComponent(props.conversionId)}/cancel`, 'PATCH', {})
  },
})

const createSendRequestAction = createAction({
  name: 'create_send_request',
  displayName: 'Create Send Request',
  description: 'Create a CoinGate send request to a beneficiary payout setting.',
  requireAuth: true,
  props: {
    ledgerAccountId: Property.ShortText({ displayName: 'Ledger Account ID', required: true }),
    beneficiaryPayoutSettingId: Property.Number({ displayName: 'Beneficiary Payout Setting ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    amountCurrencyId: Property.Number({ displayName: 'Amount Currency ID', required: true }),
    purpose: Property.ShortText({ displayName: 'Purpose', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      ledgerAccountId: string
      beneficiaryPayoutSettingId: number
      amount: string
      amountCurrencyId: number
      purpose: string
      callbackUrl?: string
      externalId?: string
    }
    return coingateRequest(authFrom(context.auth), '/send_requests', 'POST', {
      ledger_account_id: props.ledgerAccountId,
      beneficiary_payout_setting_id: props.beneficiaryPayoutSettingId,
      amount: props.amount,
      amount_currency_id: props.amountCurrencyId,
      purpose: props.purpose,
      callback_url: props.callbackUrl,
      external_id: props.externalId,
    }, undefined, true)
  },
})

const listSendRequestsAction = createAction({
  name: 'list_send_requests',
  displayName: 'List Send Requests',
  description: 'List CoinGate send requests.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { page?: number; perPage?: number }
    return coingateRequest(authFrom(context.auth), '/send_requests', 'GET', undefined, { page: props.page, per_page: props.perPage })
  },
})

const getSendRequestAction = createAction({
  name: 'get_send_request',
  displayName: 'Get Send Request',
  description: 'Retrieve a CoinGate send request by ID.',
  requireAuth: true,
  props: {
    sendRequestId: Property.ShortText({ displayName: 'Send Request ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { sendRequestId: string }
    return coingateRequest(authFrom(context.auth), `/send_requests/${encodeURIComponent(props.sendRequestId)}`)
  },
})

const confirmSendRequestAction = createAction({
  name: 'confirm_send_request',
  displayName: 'Confirm Send Request',
  description: 'Confirm a CoinGate send request exchange.',
  requireAuth: true,
  props: {
    sendRequestId: Property.ShortText({ displayName: 'Send Request ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { sendRequestId: string }
    return coingateRequest(authFrom(context.auth), `/send_requests/${encodeURIComponent(props.sendRequestId)}/confirm`, 'PATCH', {})
  },
})

const cancelSendRequestAction = createAction({
  name: 'cancel_send_request',
  displayName: 'Cancel Send Request',
  description: 'Cancel a CoinGate send request exchange.',
  requireAuth: true,
  props: {
    sendRequestId: Property.ShortText({ displayName: 'Send Request ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { sendRequestId: string }
    return coingateRequest(authFrom(context.auth), `/send_requests/${encodeURIComponent(props.sendRequestId)}/cancel`, 'PATCH', {})
  },
})

const listBeneficiariesAction = createAction({
  name: 'list_beneficiaries',
  displayName: 'List Beneficiaries',
  description: 'List CoinGate beneficiaries for payout setup.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
    beneficiaryId: Property.Number({ displayName: 'Beneficiary ID', required: false }),
    beneficiaryType: Property.ShortText({ displayName: 'Beneficiary Type', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    searchName: Property.ShortText({ displayName: 'Search Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      page?: number
      perPage?: number
      beneficiaryId?: number
      beneficiaryType?: string
      email?: string
      searchName?: string
    }
    return coingateRequest(authFrom(context.auth), '/beneficiaries', 'GET', undefined, cleanObject({
      page: props.page,
      per_page: props.perPage,
      beneficiary_id: props.beneficiaryId,
      beneficiary_type: props.beneficiaryType,
      email: props.email,
      search_name: props.searchName,
    }))
  },
})

const getBeneficiaryAction = createAction({
  name: 'get_beneficiary',
  displayName: 'Get Beneficiary',
  description: 'Retrieve a CoinGate beneficiary by ID.',
  requireAuth: true,
  props: {
    beneficiaryId: Property.ShortText({ displayName: 'Beneficiary ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { beneficiaryId: string }
    return coingateRequest(authFrom(context.auth), `/beneficiaries/${encodeURIComponent(props.beneficiaryId)}`)
  },
})

const createBeneficiaryAction = createAction({
  name: 'create_beneficiary',
  displayName: 'Create Beneficiary',
  description: 'Create a CoinGate beneficiary using the provider-supported beneficiary payload.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Beneficiary Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { body: unknown }
    return coingateRequest(authFrom(context.auth), '/beneficiaries', 'POST', jsonObject(props.body, 'Beneficiary Body'))
  },
})

const apiCallbackReceivedTrigger = createTrigger({
  name: 'api_callback_received',
  displayName: 'API Callback Received',
  description: 'Receive CoinGate order, refund, send request, billing, or payment-channel callbacks and optionally validate the callback token.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    expectedToken: Property.ShortText({ displayName: 'Expected Callback Token', required: false }),
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { expectedToken?: string; eventType?: string }
    const body = (context.payload.body ?? {}) as JsonObject
    if (props.expectedToken?.trim() && body.token !== props.expectedToken.trim()) {
      throw new Error('Invalid CoinGate callback token.')
    }
    const eventType = String(body.event ?? body.type ?? body.status ?? '')
    if (props.eventType?.trim() && eventType !== props.eventType.trim()) return []
    return [{ ...body, eventType }]
  },
})

export const coingate = createPiece({
  displayName: 'CoinGate',
  description: 'CoinGate cryptocurrency payment, refund, ledger conversion, send request, beneficiary, and callback APIs.',
  logoUrl: 'https://weavz.io/integrations/coingate.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'CoinGate API token and environment.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Custom Base URL', value: 'custom' },
          ],
        },
      }),
      baseUrl: Property.ShortText({ displayName: 'Custom Base URL', description: 'Only used when Environment is Custom Base URL.', required: false }),
    },
  }),
  actions: [
    createOrderAction,
    listOrdersAction,
    getOrderAction,
    createOrderRefundAction,
    listOrderRefundsAction,
    getOrderRefundAction,
    listLedgerAccountsAction,
    getLedgerAccountAction,
    createConversionAction,
    confirmConversionAction,
    cancelConversionAction,
    createSendRequestAction,
    listSendRequestsAction,
    getSendRequestAction,
    confirmSendRequestAction,
    cancelSendRequestAction,
    listBeneficiariesAction,
    getBeneficiaryAction,
    createBeneficiaryAction,
  ],
  triggers: [apiCallbackReceivedTrigger],
})
