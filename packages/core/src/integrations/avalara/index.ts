import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type AvalaraAuth = {
  username: string
  password: string
  environment?: 'production' | 'sandbox'
  companyCode?: string
}

function getAuth(auth: unknown): AvalaraAuth {
  const value = customAuthProps<AvalaraAuth>(auth, 'Avalara authentication')
  if (!value.username || !value.password) throw new Error('Avalara username/account ID and password/license key are required.')
  return value
}

function baseUrl(auth: AvalaraAuth): string {
  return auth.environment === 'sandbox' ? 'https://sandbox-rest.avatax.com/api/v2' : 'https://rest.avatax.com/api/v2'
}

async function avalaraRequest(authValue: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  const auth = getAuth(authValue)
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${auth.username}:${auth.password}`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Avalara-Client': 'Weavz; 1.0; ecommerce-ops-tax',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Avalara AvaTax API error (${response.status}): ${text}`)
  return data
}

function companyCode(authValue: unknown, override?: string): string {
  const auth = getAuth(authValue)
  const value = override || auth.companyCode
  if (!value) throw new Error('Avalara company code is required.')
  return value
}

const addressProps = {
  line1: Property.ShortText({ displayName: 'Address Line 1', required: true }),
  line2: Property.ShortText({ displayName: 'Address Line 2', required: false }),
  city: Property.ShortText({ displayName: 'City', required: false }),
  region: Property.ShortText({ displayName: 'Region/State', required: false }),
  postalCode: Property.ShortText({ displayName: 'Postal Code', required: true }),
  country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code.', required: true, defaultValue: 'US' }),
}

const testConnectionAction = createAction({
  name: 'test_connection',
  displayName: 'Test Connection',
  description: 'Call AvaTax utilities/ping to verify credentials and environment.',
  requireAuth: true,
  props: {},
  async run(context) {
    return avalaraRequest(context.auth, '/utilities/ping')
  },
})

const calculateTransactionTaxAction = createAction({
  name: 'calculate_transaction_tax',
  displayName: 'Calculate Transaction Tax',
  description: 'Calculate AvaTax for a sales transaction with explicit company, customer, currency, addresses, amount, quantity, and item lines.',
  requireAuth: true,
  props: {
    companyCode: Property.ShortText({ displayName: 'Company Code', description: 'Overrides the connection company code.', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'SalesOrder',
      options: { options: [{ label: 'Sales Order', value: 'SalesOrder' }, { label: 'Sales Invoice', value: 'SalesInvoice' }, { label: 'Return Order', value: 'ReturnOrder' }, { label: 'Return Invoice', value: 'ReturnInvoice' }] },
    }),
    code: Property.ShortText({ displayName: 'Document Code', description: 'Unique document/order code.', required: true }),
    date: Property.ShortText({ displayName: 'Document Date', description: 'YYYY-MM-DD.', required: true }),
    customerCode: Property.ShortText({ displayName: 'Customer Code', required: true }),
    currencyCode: Property.ShortText({ displayName: 'Currency Code', required: true, defaultValue: 'USD' }),
    commit: Property.Checkbox({ displayName: 'Commit Transaction', description: 'Commit only when the transaction should be recorded for reporting.', required: false, defaultValue: false }),
    addresses: Property.Json({ displayName: 'Addresses', description: 'AvaTax addresses object, for example ShipFrom and ShipTo.', required: true }),
    lines: Property.Json({ displayName: 'Lines', description: 'AvaTax lines array with number, quantity, amount, itemCode, taxCode, and description.', required: true }),
    discount: Property.Number({ displayName: 'Discount Amount', required: false }),
    purchaseOrderNo: Property.ShortText({ displayName: 'Purchase Order Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return avalaraRequest(context.auth, '/transactions/create', {
      method: 'POST',
      body: {
        companyCode: companyCode(context.auth, props.companyCode as string | undefined),
        type: props.type,
        code: props.code,
        date: props.date,
        customerCode: props.customerCode,
        currencyCode: props.currencyCode,
        commit: props.commit,
        addresses: props.addresses,
        lines: props.lines,
        discount: props.discount,
        purchaseOrderNo: props.purchaseOrderNo,
      },
    })
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get an AvaTax transaction by company code, transaction code, and document type.',
  requireAuth: true,
  props: {
    companyCode: Property.ShortText({ displayName: 'Company Code', description: 'Overrides the connection company code.', required: false }),
    transactionCode: Property.ShortText({ displayName: 'Transaction Code', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'SalesInvoice',
      options: { options: [{ label: 'Sales Order', value: 'SalesOrder' }, { label: 'Sales Invoice', value: 'SalesInvoice' }, { label: 'Return Order', value: 'ReturnOrder' }, { label: 'Return Invoice', value: 'ReturnInvoice' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { companyCode?: string; transactionCode: string; type: string }
    const params = new URLSearchParams()
    params.set('documentType', props.type)
    return avalaraRequest(context.auth, `/companies/${encodeURIComponent(companyCode(context.auth, props.companyCode))}/transactions/${encodeURIComponent(props.transactionCode)}?${params}`)
  },
})

const voidTransactionAction = createAction({
  name: 'void_transaction',
  displayName: 'Void Transaction',
  description: 'Void an AvaTax transaction by precise transaction code and document type.',
  requireAuth: true,
  props: {
    companyCode: Property.ShortText({ displayName: 'Company Code', description: 'Overrides the connection company code.', required: false }),
    transactionCode: Property.ShortText({ displayName: 'Transaction Code', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: true,
      defaultValue: 'SalesInvoice',
      options: { options: [{ label: 'Sales Order', value: 'SalesOrder' }, { label: 'Sales Invoice', value: 'SalesInvoice' }] },
    }),
    voidCode: Property.StaticDropdown({
      displayName: 'Void Code',
      required: true,
      defaultValue: 'DocVoided',
      options: { options: [{ label: 'Document Voided', value: 'DocVoided' }, { label: 'Document Deleted', value: 'DocDeleted' }, { label: 'Adjustment Cancelled', value: 'AdjustmentCancelled' }] },
    }),
    confirm: Property.Checkbox({ displayName: 'Confirm Void', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { companyCode?: string; transactionCode: string; type: string; voidCode: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Void to true before voiding this transaction.')
    const params = new URLSearchParams()
    params.set('documentType', props.type)
    return avalaraRequest(context.auth, `/companies/${encodeURIComponent(companyCode(context.auth, props.companyCode))}/transactions/${encodeURIComponent(props.transactionCode)}/void?${params}`, {
      method: 'POST',
      body: { code: props.voidCode },
    })
  },
})

const resolveAddressAction = createAction({
  name: 'resolve_address',
  displayName: 'Resolve Address',
  description: 'Validate and normalize an address through AvaTax ResolveAddress.',
  requireAuth: true,
  props: addressProps,
  async run(context) {
    const props = context.propsValue as { line1: string; line2?: string; city?: string; region?: string; postalCode: string; country: string }
    const params = new URLSearchParams()
    params.set('line1', props.line1)
    if (props.line2) params.set('line2', props.line2)
    if (props.city) params.set('city', props.city)
    if (props.region) params.set('region', props.region)
    params.set('postalCode', props.postalCode)
    params.set('country', props.country)
    return avalaraRequest(context.auth, `/addresses/resolve?${params}`)
  },
})

const listCompaniesAction = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'List AvaTax companies available to the credentials.',
  requireAuth: true,
  props: {
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 50 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { top?: number; skip?: number }
    const params = new URLSearchParams()
    params.set('$top', String(Math.min(Math.max(Math.floor(props.top ?? 50), 1), 1000)))
    params.set('$skip', String(Math.max(Math.floor(props.skip ?? 0), 0)))
    return avalaraRequest(context.auth, `/companies?${params}`)
  },
})

export const avalara = createPiece({
  displayName: 'Avalara AvaTax',
  description: 'AvaTax sales tax calculation, address validation, transaction lookup, and transaction voiding.',
  logoUrl: 'https://weavz.io/integrations/avalara.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'AvaTax Credentials',
    description: 'AvaTax Basic Auth credentials. Use username/password or account ID/license key.',
    required: true,
    props: {
      username: Property.ShortText({ displayName: 'Username or Account ID', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password or License Key', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: false,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'Sandbox', value: 'sandbox' }] },
      }),
      companyCode: Property.ShortText({ displayName: 'Default Company Code', required: false }),
    },
  }),
  actions: [
    testConnectionAction,
    listCompaniesAction,
    calculateTransactionTaxAction,
    getTransactionAction,
    voidTransactionAction,
    resolveAddressAction,
  ],
  triggers: [],
})
