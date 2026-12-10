import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ClearTaxAuth = {
  authToken: string
  gstin: string
  environment?: 'production' | 'sandbox'
  branch?: string
}

function getAuth(auth: unknown): ClearTaxAuth {
  const value = customAuthProps<ClearTaxAuth>(auth, 'ClearTax authentication')
  if (!value.authToken) throw new Error('ClearTax user auth token is required.')
  if (!value.gstin) throw new Error('ClearTax GSTIN is required.')
  return value
}

function baseUrl(auth: ClearTaxAuth): string {
  return auth.environment === 'sandbox' ? 'https://api-sandbox.clear.in' : 'https://api.clear.in'
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

async function clearTaxRequest(authValue: unknown, path: string, options: { method?: string; body?: JsonObject; query?: JsonObject; product?: string } = {}) {
  const auth = getAuth(authValue)
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.append(key, String(value))
  }
  const response = await fetch(`${baseUrl(auth)}${path}${params.toString() ? `?${params}` : ''}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Cleartax-Auth-Token': auth.authToken,
      gstin: auth.gstin,
      ...(auth.branch ? { branch: auth.branch } : {}),
      ...(options.product ? { 'x-cleartax-product': options.product } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`ClearTax API error (${response.status}): ${text || response.statusText}`)
  return data
}

const addGstinAction = createAction({
  name: 'add_or_update_gstin',
  displayName: 'Add Or Update GSTIN',
  description: 'Add or update a GSTIN in ClearTax E-Invoicing.',
  requireAuth: true,
  props: {
    legalName: Property.ShortText({ displayName: 'Legal Name', required: false }),
    tradeName: Property.ShortText({ displayName: 'Trade Name', required: false }),
    gstin: Property.ShortText({ displayName: 'GSTIN Override', description: 'Defaults to the connection GSTIN.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as Record<string, unknown>
    return clearTaxRequest(context.auth, '/einv/v1/gstin', {
      method: 'POST',
      body: clean({
        gstin: props.gstin ?? auth.gstin,
        legal_name: props.legalName,
        trade_name: props.tradeName,
        ...(typeof props.additionalBody === 'object' && props.additionalBody ? (props.additionalBody as JsonObject) : {}),
      }),
    })
  },
})

const storeNicCredentialsAction = createAction({
  name: 'store_nic_credentials',
  displayName: 'Store NIC Credentials',
  description: 'Store or update NIC credentials for the GSTIN in ClearTax E-Invoicing.',
  requireAuth: true,
  props: {
    username: Property.ShortText({ displayName: 'NIC Username', required: true }),
    password: Property.ShortText({ displayName: 'NIC Password', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Credential Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as { username: string; password: string; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm Credential Update must be checked before storing NIC credentials.')
    return clearTaxRequest(context.auth, '/einv/v2/nic_credentials/store_nic_credentials', {
      method: 'POST',
      product: 'EInvoice',
      body: { gstin: auth.gstin, username: props.username, password: props.password },
    })
  },
})

const generateIrnAction = createAction({
  name: 'generate_irn',
  displayName: 'Generate IRN',
  description: 'Generate an IRN for one or more ClearTax B2B e-invoice objects.',
  requireAuth: true,
  props: {
    transactionRequests: Property.Json({ displayName: 'Transaction Requests', description: 'Array of ClearTax E-Invoice custom objects.', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm IRN Generation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { transactionRequests: unknown; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm IRN Generation must be checked before generating IRNs.')
    return clearTaxRequest(context.auth, '/einv/v2/eInvoice/generate', {
      method: 'PUT',
      body: { transaction: props.transactionRequests },
    })
  },
})

const cancelIrnAction = createAction({
  name: 'cancel_irn',
  displayName: 'Cancel IRN',
  description: 'Cancel an IRN through ClearTax E-Invoicing.',
  requireAuth: true,
  props: {
    irn: Property.ShortText({ displayName: 'IRN', required: true }),
    cancelReason: Property.ShortText({ displayName: 'Cancel Reason', required: true }),
    cancelRemarks: Property.LongText({ displayName: 'Cancel Remarks', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm IRN Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { irn: string; cancelReason: string; cancelRemarks?: string; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm IRN Cancellation must be checked before cancelling an IRN.')
    return clearTaxRequest(context.auth, '/einv/v2/eInvoice/cancel', {
      method: 'PUT',
      body: { irn: props.irn, cancel_reason: props.cancelReason, cancel_remarks: props.cancelRemarks },
    })
  },
})

const getEinvoiceByIrnAction = createAction({
  name: 'get_e_invoice_by_irn',
  displayName: 'Get E-Invoice By IRN',
  description: 'Fetch up to five e-invoices from ClearTax by IRN.',
  requireAuth: true,
  props: {
    irn: Property.ShortText({ displayName: 'IRN', description: 'One IRN, or repeated/comma-separated IRNs accepted by the provider.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { irn: string }
    return clearTaxRequest(context.auth, '/einv/v2/eInvoice/get', { query: { irn: props.irn } })
  },
})

const generateEwaybillByIrnAction = createAction({
  name: 'generate_ewaybill_by_irn',
  displayName: 'Generate E-Waybill By IRN',
  description: 'Generate an e-waybill for a ClearTax e-invoice IRN.',
  requireAuth: true,
  props: {
    requestBody: Property.Json({ displayName: 'E-Waybill Request Body', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm E-Waybill Generation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { requestBody: JsonObject; confirm?: boolean }
    if (!props.confirm) throw new Error('Confirm E-Waybill Generation must be checked before generating an e-waybill.')
    return clearTaxRequest(context.auth, '/einv/v2/eInvoice/ewaybill', { method: 'POST', body: props.requestBody })
  },
})

export const cleartax = createPiece({
  displayName: 'ClearTax',
  description: 'India GST e-invoicing operations including GSTIN setup, NIC credentials, IRN generation/cancellation, and e-waybills.',
  logoUrl: 'https://weavz.io/integrations/cleartax.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    description: 'Use a ClearTax E-Invoicing user auth token and GSTIN.',
    required: true,
    props: {
      authToken: PieceAuth.SecretText({ displayName: 'User Auth Token', required: true }),
      gstin: Property.ShortText({ displayName: 'GSTIN', required: true }),
      branch: Property.ShortText({ displayName: 'Branch', required: false }),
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
  actions: [addGstinAction, storeNicCredentialsAction, generateIrnAction, cancelIrnAction, getEinvoiceByIrnAction, generateEwaybillByIrnAction],
  triggers: [],
})
