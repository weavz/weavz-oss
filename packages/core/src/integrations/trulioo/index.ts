import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.trulioo.com/v3'

async function truliooRequest(token: string, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Trulioo API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function token(context: { auth: unknown }): string {
  return secretTextValue(context.auth, 'Trulioo bearer token')
}

const listPackages = createAction({
  name: 'list_packages',
  displayName: 'List Packages',
  description: 'List verification packages enabled for the Trulioo account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return truliooRequest(token(context), '/account/packages')
  },
})

const verifyPerson = createAction({
  name: 'verify_person',
  displayName: 'Verify Person',
  description: 'Run a normalized person verification. Provide only the exact required country/package fields.',
  requireAuth: true,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'ISO country code for verification.', required: true }),
    dataFields: Property.Json({ displayName: 'Person Data Fields', required: true }),
    verificationType: Property.StaticDropdown({
      displayName: 'Verification Type',
      required: false,
      defaultValue: 'Live',
      options: { options: [{ label: 'Live', value: 'Live' }, { label: 'Demo', value: 'Demo' }] },
    }),
    customerReferenceId: Property.ShortText({ displayName: 'Customer Reference ID', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    consentForDataSources: Property.Json({ displayName: 'Consent for Data Sources', description: 'Array of data source names with end-user consent.', required: false }),
    verboseMode: Property.Checkbox({ displayName: 'Verbose Mode', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return truliooRequest(token(context), '/verifications/verify', 'POST', {
      VerificationType: props.verificationType || 'Live',
      PackageId: props.packageId,
      CountryCode: props.countryCode,
      DataFields: props.dataFields,
      ...(props.customerReferenceId ? { CustomerReferenceID: props.customerReferenceId } : {}),
      ...(props.callbackUrl ? { CallBackUrl: props.callbackUrl } : {}),
      ...(props.consentForDataSources ? { ConsentForDataSources: props.consentForDataSources } : {}),
      VerboseMode: props.verboseMode === true,
    })
  },
})

const verifyBusiness = createAction({
  name: 'verify_business',
  displayName: 'Verify Business',
  description: 'Run a normalized KYB business verification.',
  requireAuth: true,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
    countryCode: Property.ShortText({ displayName: 'Country Code', required: true }),
    businessDataFields: Property.Json({ displayName: 'Business Data Fields', required: true }),
    verificationType: Property.StaticDropdown({
      displayName: 'Verification Type',
      required: false,
      defaultValue: 'Live',
      options: { options: [{ label: 'Live', value: 'Live' }, { label: 'Demo', value: 'Demo' }] },
    }),
    customerReferenceId: Property.ShortText({ displayName: 'Customer Reference ID', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    consentForDataSources: Property.Json({ displayName: 'Consent for Data Sources', required: false }),
    verboseMode: Property.Checkbox({ displayName: 'Verbose Mode', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return truliooRequest(token(context), '/business/verify', 'POST', {
      VerificationType: props.verificationType || 'Live',
      PackageId: props.packageId,
      CountryCode: props.countryCode,
      BusinessDataFields: props.businessDataFields,
      ...(props.customerReferenceId ? { CustomerReferenceID: props.customerReferenceId } : {}),
      ...(props.callbackUrl ? { CallBackUrl: props.callbackUrl } : {}),
      ...(props.consentForDataSources ? { ConsentForDataSources: props.consentForDataSources } : {}),
      VerboseMode: props.verboseMode === true,
    })
  },
})

const getTransactionStatus = createAction({
  name: 'get_transaction_status',
  displayName: 'Get Transaction Status',
  description: 'Retrieve asynchronous verification status by TransactionID.',
  requireAuth: true,
  props: { transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }) },
  async run(context) {
    return truliooRequest(token(context), `/verifications/transaction/${encodeURIComponent((context.propsValue as { transactionId: string }).transactionId)}/status`)
  },
})

const getTransactionRecord = createAction({
  name: 'get_transaction_record',
  displayName: 'Get Transaction Record',
  description: 'Retrieve final person verification results by TransactionRecordID.',
  requireAuth: true,
  props: { transactionRecordId: Property.ShortText({ displayName: 'Transaction Record ID', required: true }) },
  async run(context) {
    return truliooRequest(token(context), `/verifications/transactionrecord/${encodeURIComponent((context.propsValue as { transactionRecordId: string }).transactionRecordId)}`)
  },
})

const getBusinessSearchResult = createAction({
  name: 'get_business_search_result',
  displayName: 'Get Business Search Result',
  description: 'Retrieve a business search result by transaction record ID.',
  requireAuth: true,
  props: { transactionRecordId: Property.ShortText({ displayName: 'Transaction Record ID', required: true }) },
  async run(context) {
    return truliooRequest(token(context), `/business/search/transactionrecord/${encodeURIComponent((context.propsValue as { transactionRecordId: string }).transactionRecordId)}`)
  },
})

const callbackEvent = createTrigger({
  name: 'callback_event',
  displayName: 'Callback Event',
  description: 'Receive Trulioo transaction callback payloads from verification requests.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { TransactionID: '00000000-0000-0000-0000-000000000000', Status: 'Success' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const trulioo = createPiece({
  displayName: 'Trulioo',
  description: 'Global KYC/KYB identity and business verification via the Trulioo normalized API.',
  logoUrl: 'https://weavz.io/integrations/trulioo.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Bearer Token',
    description: 'Trulioo platform bearer token.',
    required: true,
  }),
  actions: [listPackages, verifyPerson, verifyBusiness, getTransactionStatus, getTransactionRecord, getBusinessSearchResult],
  triggers: [callbackEvent],
})
