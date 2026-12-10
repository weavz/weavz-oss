import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type MpesaAuth = {
  consumerKey: string
  consumerSecret: string
  environment: 'sandbox' | 'production'
  businessShortCode: string
  passkey: string
  initiatorName?: string
  securityCredential?: string
}

function mpesaBaseUrl(auth: MpesaAuth): string {
  return auth.environment === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke'
}

function base64Encode(value: string): string {
  if (typeof btoa === 'function') return btoa(value)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const bytes = new TextEncoder().encode(value)
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const triple = (a << 16) | (b << 8) | c
    output += chars[(triple >> 18) & 63]
    output += chars[(triple >> 12) & 63]
    output += i + 1 < bytes.length ? chars[(triple >> 6) & 63] : '='
    output += i + 2 < bytes.length ? chars[triple & 63] : '='
  }
  return output
}

function darajaTimestamp(input?: string): string {
  if (input?.trim()) return input.trim()
  const date = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
}

function headersObject(headers: Record<string, unknown> | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (Array.isArray(value)) {
      result[key] = value.map(String).join(', ')
    } else if (value !== undefined && value !== null) {
      result[key] = String(value)
    }
  }
  return result
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function mpesaAccessToken(auth: MpesaAuth): Promise<string> {
  const response = await fetch(`${mpesaBaseUrl(auth)}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${base64Encode(`${auth.consumerKey}:${auth.consumerSecret}`)}`,
      Accept: 'application/json',
    },
  })
  const payload = await readJsonResponse(response) as JsonObject
  if (!response.ok) {
    throw new Error(`M-Pesa Daraja token error (${response.status}): ${JSON.stringify(payload)}`)
  }
  if (typeof payload.access_token !== 'string' || !payload.access_token.trim()) {
    throw new Error('M-Pesa Daraja token response did not include access_token.')
  }
  return payload.access_token.trim()
}

async function mpesaRequest(auth: MpesaAuth, path: string, body: JsonObject): Promise<unknown> {
  const token = await mpesaAccessToken(auth)
  const response = await fetch(`${mpesaBaseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const payload = await readJsonResponse(response)
  if (!response.ok) {
    throw new Error(`M-Pesa Daraja API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

function initiatorAuth(auth: MpesaAuth): { initiatorName: string; securityCredential: string } {
  if (!auth.initiatorName?.trim()) {
    throw new Error('M-Pesa Daraja initiator name is required for this action.')
  }
  if (!auth.securityCredential?.trim()) {
    throw new Error('M-Pesa Daraja security credential is required for this action.')
  }
  return {
    initiatorName: auth.initiatorName.trim(),
    securityCredential: auth.securityCredential.trim(),
  }
}

const initiateStkPushAction = createAction({
  name: 'initiate_stk_push',
  displayName: 'Initiate STK Push',
  description: 'Create an M-Pesa Express STK Push checkout request.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in KES.', required: true }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', description: 'MSISDN in Safaricom format, for example 2547XXXXXXXX.', required: true }),
    accountReference: Property.ShortText({ displayName: 'Account Reference', required: true }),
    transactionDescription: Property.ShortText({ displayName: 'Transaction Description', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'HTTPS endpoint that receives the STK callback.', required: true }),
    transactionType: Property.StaticDropdown({
      displayName: 'Transaction Type',
      required: false,
      defaultValue: 'CustomerPayBillOnline',
      options: {
        options: [
          { label: 'PayBill', value: 'CustomerPayBillOnline' },
          { label: 'Buy Goods', value: 'CustomerBuyGoodsOnline' },
        ],
      },
    }),
    timestamp: Property.ShortText({ displayName: 'Timestamp Override', description: 'Optional Daraja timestamp in YYYYMMDDHHmmss format.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      amount: number
      phoneNumber: string
      accountReference: string
      transactionDescription: string
      callbackUrl: string
      transactionType?: string
      timestamp?: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const timestamp = darajaTimestamp(props.timestamp)
    return mpesaRequest(auth, '/mpesa/stkpush/v1/processrequest', {
      BusinessShortCode: auth.businessShortCode,
      Password: base64Encode(`${auth.businessShortCode}${auth.passkey}${timestamp}`),
      Timestamp: timestamp,
      TransactionType: props.transactionType ?? 'CustomerPayBillOnline',
      Amount: Math.floor(Number(props.amount)),
      PartyA: props.phoneNumber,
      PartyB: auth.businessShortCode,
      PhoneNumber: props.phoneNumber,
      CallBackURL: props.callbackUrl,
      AccountReference: props.accountReference,
      TransactionDesc: props.transactionDescription,
    })
  },
})

const queryStkPushAction = createAction({
  name: 'query_stk_push',
  displayName: 'Query STK Push',
  description: 'Query the current status of an M-Pesa Express STK Push request.',
  requireAuth: true,
  props: {
    checkoutRequestId: Property.ShortText({ displayName: 'Checkout Request ID', required: true }),
    timestamp: Property.ShortText({ displayName: 'Timestamp Override', description: 'Optional Daraja timestamp in YYYYMMDDHHmmss format.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { checkoutRequestId: string; timestamp?: string }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const timestamp = darajaTimestamp(props.timestamp)
    return mpesaRequest(auth, '/mpesa/stkpushquery/v1/query', {
      BusinessShortCode: auth.businessShortCode,
      Password: base64Encode(`${auth.businessShortCode}${auth.passkey}${timestamp}`),
      Timestamp: timestamp,
      CheckoutRequestID: props.checkoutRequestId,
    })
  },
})

const registerC2BUrlsAction = createAction({
  name: 'register_c2b_urls',
  displayName: 'Register C2B URLs',
  description: 'Register confirmation and validation callback URLs for C2B payments.',
  requireAuth: true,
  props: {
    shortCode: Property.ShortText({ displayName: 'Short Code', description: 'PayBill or Till number to register.', required: true }),
    confirmationUrl: Property.ShortText({ displayName: 'Confirmation URL', required: true }),
    validationUrl: Property.ShortText({ displayName: 'Validation URL', required: true }),
    responseType: Property.StaticDropdown({
      displayName: 'Response Type',
      required: false,
      defaultValue: 'Completed',
      options: {
        options: [
          { label: 'Completed', value: 'Completed' },
          { label: 'Cancelled', value: 'Cancelled' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      shortCode: string
      confirmationUrl: string
      validationUrl: string
      responseType?: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    return mpesaRequest(auth, '/mpesa/c2b/v1/registerurl', {
      ShortCode: props.shortCode,
      ResponseType: props.responseType ?? 'Completed',
      ConfirmationURL: props.confirmationUrl,
      ValidationURL: props.validationUrl,
    })
  },
})

const simulateC2BPaymentAction = createAction({
  name: 'simulate_c2b_payment',
  displayName: 'Simulate C2B Payment',
  description: 'Run the Daraja sandbox C2B simulation endpoint. This action is disabled for production credentials.',
  requireAuth: true,
  props: {
    shortCode: Property.ShortText({ displayName: 'Short Code', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    msisdn: Property.ShortText({ displayName: 'MSISDN', description: 'Sandbox customer phone number.', required: true }),
    billRefNumber: Property.ShortText({ displayName: 'Bill Reference Number', required: true }),
    commandId: Property.StaticDropdown({
      displayName: 'Command ID',
      required: false,
      defaultValue: 'CustomerPayBillOnline',
      options: {
        options: [
          { label: 'PayBill', value: 'CustomerPayBillOnline' },
          { label: 'Buy Goods', value: 'CustomerBuyGoodsOnline' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      shortCode: string
      amount: number
      msisdn: string
      billRefNumber: string
      commandId?: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    if (auth.environment !== 'sandbox') {
      throw new Error('C2B simulation is available only in the Daraja sandbox environment.')
    }
    return mpesaRequest(auth, '/mpesa/c2b/v1/simulate', {
      ShortCode: props.shortCode,
      CommandID: props.commandId ?? 'CustomerPayBillOnline',
      Amount: Math.floor(Number(props.amount)),
      Msisdn: props.msisdn,
      BillRefNumber: props.billRefNumber,
    })
  },
})

const requestB2CPaymentAction = createAction({
  name: 'request_b2c_payment',
  displayName: 'Request B2C Payment',
  description: 'Initiate a Daraja Business-to-Customer disbursement such as salary, business, or promotional payment.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in KES.', required: true }),
    partyA: Property.ShortText({ displayName: 'Party A Short Code', description: 'Business shortcode sending funds.', required: true }),
    partyB: Property.ShortText({ displayName: 'Party B MSISDN', description: 'Customer phone number receiving funds.', required: true }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: true }),
    queueTimeoutUrl: Property.ShortText({ displayName: 'Queue Timeout URL', required: true }),
    remarks: Property.ShortText({ displayName: 'Remarks', required: true }),
    occasion: Property.ShortText({ displayName: 'Occasion', required: false }),
    commandId: Property.StaticDropdown({
      displayName: 'Command ID',
      required: true,
      defaultValue: 'BusinessPayment',
      options: {
        options: [
          { label: 'Business Payment', value: 'BusinessPayment' },
          { label: 'Salary Payment', value: 'SalaryPayment' },
          { label: 'Promotion Payment', value: 'PromotionPayment' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      amount: number
      partyA: string
      partyB: string
      resultUrl: string
      queueTimeoutUrl: string
      remarks: string
      occasion?: string
      commandId: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const initiator = initiatorAuth(auth)
    return mpesaRequest(auth, '/mpesa/b2c/v1/paymentrequest', {
      InitiatorName: initiator.initiatorName,
      SecurityCredential: initiator.securityCredential,
      CommandID: props.commandId,
      Amount: Math.floor(Number(props.amount)),
      PartyA: props.partyA,
      PartyB: props.partyB,
      Remarks: props.remarks,
      QueueTimeOutURL: props.queueTimeoutUrl,
      ResultURL: props.resultUrl,
      Occasion: props.occasion,
    })
  },
})

const requestB2BPaymentAction = createAction({
  name: 'request_b2b_payment',
  displayName: 'Request B2B Payment',
  description: 'Initiate a Daraja Business-to-Business payment between shortcodes.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in KES.', required: true }),
    partyA: Property.ShortText({ displayName: 'Party A Short Code', description: 'Sending organization shortcode.', required: true }),
    partyB: Property.ShortText({ displayName: 'Party B Short Code', description: 'Receiving organization shortcode.', required: true }),
    accountReference: Property.ShortText({ displayName: 'Account Reference', required: false }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: true }),
    queueTimeoutUrl: Property.ShortText({ displayName: 'Queue Timeout URL', required: true }),
    remarks: Property.ShortText({ displayName: 'Remarks', required: true }),
    senderIdentifierType: Property.ShortText({ displayName: 'Sender Identifier Type', required: false, defaultValue: '4' }),
    receiverIdentifierType: Property.ShortText({ displayName: 'Receiver Identifier Type', required: false, defaultValue: '4' }),
    commandId: Property.StaticDropdown({
      displayName: 'Command ID',
      required: true,
      defaultValue: 'BusinessPayBill',
      options: {
        options: [
          { label: 'Business Pay Bill', value: 'BusinessPayBill' },
          { label: 'Business Buy Goods', value: 'BusinessBuyGoods' },
          { label: 'Disburse Funds To Business', value: 'DisburseFundsToBusiness' },
          { label: 'Business To Business Transfer', value: 'BusinessToBusinessTransfer' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      amount: number
      partyA: string
      partyB: string
      accountReference?: string
      resultUrl: string
      queueTimeoutUrl: string
      remarks: string
      senderIdentifierType?: string
      receiverIdentifierType?: string
      commandId: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const initiator = initiatorAuth(auth)
    return mpesaRequest(auth, '/mpesa/b2b/v1/paymentrequest', {
      Initiator: initiator.initiatorName,
      SecurityCredential: initiator.securityCredential,
      CommandID: props.commandId,
      SenderIdentifierType: props.senderIdentifierType ?? '4',
      RecieverIdentifierType: props.receiverIdentifierType ?? '4',
      Amount: Math.floor(Number(props.amount)),
      PartyA: props.partyA,
      PartyB: props.partyB,
      AccountReference: props.accountReference,
      Remarks: props.remarks,
      QueueTimeOutURL: props.queueTimeoutUrl,
      ResultURL: props.resultUrl,
    })
  },
})

const queryTransactionStatusAction = createAction({
  name: 'query_transaction_status',
  displayName: 'Query Transaction Status',
  description: 'Request Daraja transaction status for a transaction ID or originator conversation ID.',
  requireAuth: true,
  props: {
    partyA: Property.ShortText({ displayName: 'Party A Short Code', required: true }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: true }),
    queueTimeoutUrl: Property.ShortText({ displayName: 'Queue Timeout URL', required: true }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: false }),
    originatorConversationId: Property.ShortText({ displayName: 'Originator Conversation ID', required: false }),
    identifierType: Property.ShortText({ displayName: 'Identifier Type', required: false, defaultValue: '4' }),
    remarks: Property.ShortText({ displayName: 'Remarks', required: false, defaultValue: 'Transaction status request.' }),
    occasion: Property.ShortText({ displayName: 'Occasion', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      partyA: string
      resultUrl: string
      queueTimeoutUrl: string
      transactionId?: string
      originatorConversationId?: string
      identifierType?: string
      remarks?: string
      occasion?: string
    }
    if (!props.transactionId && !props.originatorConversationId) {
      throw new Error('Provide transactionId or originatorConversationId.')
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const initiator = initiatorAuth(auth)
    return mpesaRequest(auth, '/mpesa/transactionstatus/v1/query', {
      Initiator: initiator.initiatorName,
      SecurityCredential: initiator.securityCredential,
      CommandID: 'TransactionStatusQuery',
      TransactionID: props.transactionId,
      OriginatorConversationID: props.originatorConversationId,
      PartyA: props.partyA,
      IdentifierType: props.identifierType ?? '4',
      ResultURL: props.resultUrl,
      QueueTimeOutURL: props.queueTimeoutUrl,
      Remarks: props.remarks ?? 'Transaction status request.',
      Occasion: props.occasion,
    })
  },
})

const queryAccountBalanceAction = createAction({
  name: 'query_account_balance',
  displayName: 'Query Account Balance',
  description: 'Request the Daraja account balance for a shortcode.',
  requireAuth: true,
  props: {
    partyA: Property.ShortText({ displayName: 'Party A Short Code', required: true }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: true }),
    queueTimeoutUrl: Property.ShortText({ displayName: 'Queue Timeout URL', required: true }),
    identifierType: Property.ShortText({ displayName: 'Identifier Type', required: false, defaultValue: '4' }),
    remarks: Property.ShortText({ displayName: 'Remarks', required: false, defaultValue: 'Get account balance.' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      partyA: string
      resultUrl: string
      queueTimeoutUrl: string
      identifierType?: string
      remarks?: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const initiator = initiatorAuth(auth)
    return mpesaRequest(auth, '/mpesa/accountbalance/v1/query', {
      Initiator: initiator.initiatorName,
      SecurityCredential: initiator.securityCredential,
      CommandID: 'AccountBalance',
      PartyA: props.partyA,
      IdentifierType: props.identifierType ?? '4',
      Remarks: props.remarks ?? 'Get account balance.',
      QueueTimeOutURL: props.queueTimeoutUrl,
      ResultURL: props.resultUrl,
    })
  },
})

const reverseTransactionAction = createAction({
  name: 'reverse_transaction',
  displayName: 'Reverse Transaction',
  description: 'Request a Daraja transaction reversal.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in KES.', required: true }),
    receiverParty: Property.ShortText({ displayName: 'Receiver Party', description: 'Shortcode that received the original transaction.', required: true }),
    resultUrl: Property.ShortText({ displayName: 'Result URL', required: true }),
    queueTimeoutUrl: Property.ShortText({ displayName: 'Queue Timeout URL', required: true }),
    receiverIdentifierType: Property.ShortText({ displayName: 'Receiver Identifier Type', required: false, defaultValue: '4' }),
    remarks: Property.ShortText({ displayName: 'Remarks', required: false, defaultValue: 'Transaction reversal request.' }),
    occasion: Property.ShortText({ displayName: 'Occasion', required: false, defaultValue: 'Transaction reversal request.' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      transactionId: string
      amount: number
      receiverParty: string
      resultUrl: string
      queueTimeoutUrl: string
      receiverIdentifierType?: string
      remarks?: string
      occasion?: string
    }
    const auth = customAuthProps<MpesaAuth>(context.auth, 'M-Pesa Daraja authentication')
    const initiator = initiatorAuth(auth)
    return mpesaRequest(auth, '/mpesa/reversal/v1/request', {
      Initiator: initiator.initiatorName,
      SecurityCredential: initiator.securityCredential,
      CommandID: 'TransactionReversal',
      TransactionID: props.transactionId,
      Amount: Math.floor(Number(props.amount)),
      ReceiverParty: props.receiverParty,
      RecieverIdentifierType: props.receiverIdentifierType ?? '4',
      ResultURL: props.resultUrl,
      QueueTimeOutURL: props.queueTimeoutUrl,
      Remarks: props.remarks ?? 'Transaction reversal request.',
      Occasion: props.occasion ?? 'Transaction reversal request.',
    })
  },
})

const callbackReceivedTrigger = createTrigger({
  name: 'callback_received',
  displayName: 'Callback Received',
  description: 'Receive M-Pesa Daraja STK or C2B callback payloads. Public Daraja docs do not define a general HMAC signature for these callbacks.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      defaultValue: 'any',
      options: {
        options: [
          { label: 'Any', value: 'any' },
          { label: 'STK Callback', value: 'stk' },
          { label: 'C2B Validation', value: 'c2b_validation' },
          { label: 'C2B Confirmation', value: 'c2b_confirmation' },
        ],
      },
    }),
  },
  sampleData: {
    Body: {
      stkCallback: {
        MerchantRequestID: '29115-34620561-1',
        CheckoutRequestID: 'ws_CO_191220191020363925',
        ResultCode: 0,
        ResultDesc: 'The service request is processed successfully.',
      },
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = (context.payload.body ?? {}) as JsonObject
    return [{
      ...body,
      headers: headersObject(context.payload.headers as Record<string, unknown> | undefined),
      eventType: (context.propsValue as { eventType?: string }).eventType ?? 'any',
    }]
  },
})

export const mpesaDaraja = createPiece({
  displayName: 'M-Pesa Daraja',
  description: 'Safaricom Daraja APIs for M-Pesa Express, C2B, B2C, B2B, reversals, status, balance, and callbacks.',
  logoUrl: 'https://weavz.io/integrations/mpesa-daraja.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Safaricom Daraja app credentials, M-Pesa Express shortcode details, and optional initiator credentials.',
    required: true,
    props: {
      consumerKey: Property.ShortText({ displayName: 'Consumer Key', required: true }),
      consumerSecret: PieceAuth.SecretText({ displayName: 'Consumer Secret', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: {
          options: [
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Production', value: 'production' },
          ],
        },
      }),
      businessShortCode: Property.ShortText({ displayName: 'Business Short Code', description: 'M-Pesa Express BusinessShortCode.', required: true }),
      passkey: PieceAuth.SecretText({ displayName: 'Passkey', description: 'M-Pesa Express Lipa Na M-Pesa passkey.', required: true }),
      initiatorName: Property.ShortText({ displayName: 'Initiator Name', description: 'Required for B2C, B2B, reversal, transaction status, and account balance actions.', required: false }),
      securityCredential: PieceAuth.SecretText({ displayName: 'Security Credential', description: 'Encrypted Daraja initiator security credential.', required: false }),
    },
  }),
  actions: [
    initiateStkPushAction,
    queryStkPushAction,
    registerC2BUrlsAction,
    simulateC2BPaymentAction,
    requestB2CPaymentAction,
    requestB2BPaymentAction,
    queryTransactionStatusAction,
    queryAccountBalanceAction,
    reverseTransactionAction,
  ],
  triggers: [callbackReceivedTrigger],
})
