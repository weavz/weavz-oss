import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CircleMintAuth = {
  apiKey: string
  environment?: 'production' | 'sandbox'
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function baseUrl(auth: CircleMintAuth): string {
  return auth.environment === 'production' ? 'https://api.circle.com' : 'https://api-sandbox.circle.com'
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

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function circleRequest(auth: CircleMintAuth, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiKey}`,
    Accept: 'application/json',
  }
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    bodyString = JSON.stringify(body)
  }
  const response = await fetch(`${baseUrl(auth)}${path}${queryString(query)}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Circle Mint API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

function authFrom(contextAuth: unknown): CircleMintAuth {
  return customAuthProps<CircleMintAuth>(contextAuth, 'Circle Mint authentication')
}

const paginationProps = {
  pageBefore: Property.ShortText({ displayName: 'Page Before', required: false }),
  pageAfter: Property.ShortText({ displayName: 'Page After', required: false }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
}

const getConfigurationAction = createAction({
  name: 'get_configuration',
  displayName: 'Get Configuration',
  description: 'Get Circle Mint account configuration, including the master wallet ID.',
  requireAuth: true,
  props: {},
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/configuration')
  },
})

const listBalancesAction = createAction({
  name: 'list_balances',
  displayName: 'List Balances',
  description: 'Retrieve available Circle Mint business account balances.',
  requireAuth: true,
  props: {},
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/balances')
  },
})

const listDepositsAction = createAction({
  name: 'list_deposits',
  displayName: 'List Deposits',
  description: 'List Circle Mint fiat and business account deposits with pagination filters.',
  requireAuth: true,
  props: {
    ...paginationProps,
    type: Property.ShortText({ displayName: 'Type', description: 'Optional deposit type such as wire.', required: false }),
    walletId: Property.ShortText({ displayName: 'Wallet ID', required: false }),
    from: Property.ShortText({ displayName: 'From', description: 'Inclusive ISO 8601 date-time.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'Inclusive ISO 8601 date-time.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/deposits', 'GET', undefined, props)
  },
})

const createDepositAddressAction = createAction({
  name: 'create_deposit_address',
  displayName: 'Create Deposit Address',
  description: 'Create a Circle Mint business account deposit address.',
  requireAuth: true,
  props: {
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'UUID v4 idempotency key.', required: true }),
    additionalBody: Property.Json({ displayName: 'Additional Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { idempotencyKey: string; additionalBody?: unknown }
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/wallets/addresses/deposit', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Body') ?? {}),
      idempotencyKey: props.idempotencyKey,
    }))
  },
})

const listDepositAddressesAction = createAction({
  name: 'list_deposit_addresses',
  displayName: 'List Deposit Addresses',
  description: 'List Circle Mint business account deposit addresses.',
  requireAuth: true,
  props: {},
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/wallets/addresses/deposit')
  },
})

const createRecipientAddressAction = createAction({
  name: 'create_recipient_address',
  displayName: 'Create Recipient Address',
  description: 'Create a verified recipient address for Circle Mint business account transfers.',
  requireAuth: true,
  props: {
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    addressTag: Property.ShortText({ displayName: 'Address Tag / Memo', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idempotencyKey: string
      address: string
      description: string
      addressTag?: string
      additionalBody?: unknown
    }
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/wallets/addresses/recipient', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Body') ?? {}),
      idempotencyKey: props.idempotencyKey,
      address: props.address,
      description: props.description,
      addressTag: props.addressTag,
    }))
  },
})

const listRecipientAddressesAction = createAction({
  name: 'list_recipient_addresses',
  displayName: 'List Recipient Addresses',
  description: 'List verified Circle Mint recipient addresses eligible for transfers.',
  requireAuth: true,
  props: {},
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/wallets/addresses/recipient')
  },
})

const createTransferAction = createAction({
  name: 'create_transfer',
  displayName: 'Create Transfer',
  description: 'Create an onchain transfer from a Circle Mint business account to a verified recipient address.',
  requireAuth: true,
  props: {
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    sourceWalletId: Property.ShortText({ displayName: 'Source Wallet ID', description: 'Optional. If omitted, Circle uses the main wallet for the account.', required: false }),
    destinationAddressId: Property.ShortText({ displayName: 'Verified Blockchain Address ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: false }),
    customerExternalRef: Property.ShortText({ displayName: 'Customer External Reference', description: 'Optional reconciliation reference supported for cross-entity transfers.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Transfer Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idempotencyKey: string
      sourceWalletId?: string
      destinationAddressId: string
      amount: string
      currency?: string
      customerExternalRef?: string
      additionalBody?: unknown
    }
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/transfers', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Transfer Fields') ?? {}),
      idempotencyKey: props.idempotencyKey,
      source: props.sourceWalletId ? { type: 'wallet', id: props.sourceWalletId } : undefined,
      destination: { type: 'verified_blockchain', addressId: props.destinationAddressId },
      amount: cleanObject({ amount: props.amount, currency: props.currency }),
      customerExternalRef: props.customerExternalRef,
    }))
  },
})

const listTransfersAction = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List Circle Mint business account transfers.',
  requireAuth: true,
  props: {
    ...paginationProps,
    walletId: Property.ShortText({ displayName: 'Wallet ID', required: false }),
    sourceWalletId: Property.ShortText({ displayName: 'Source Wallet ID', required: false }),
    destinationWalletId: Property.ShortText({ displayName: 'Destination Wallet ID', required: false }),
    from: Property.ShortText({ displayName: 'From', required: false }),
    to: Property.ShortText({ displayName: 'To', required: false }),
  },
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/businessAccount/transfers', 'GET', undefined, context.propsValue as unknown as JsonObject)
  },
})

const createAddressBookRecipientAction = createAction({
  name: 'create_address_book_recipient',
  displayName: 'Create Address Book Recipient',
  description: 'Create a Circle Stablecoin Payouts address book recipient.',
  requireAuth: true,
  props: {
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    chain: Property.ShortText({ displayName: 'Chain', description: 'Circle chain code such as ETH, SOL, BASE, ARB, or XRP.', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: true }),
    addressTag: Property.ShortText({ displayName: 'Address Tag / Memo', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Recipient metadata object.', required: true }),
    identity: Property.Json({ displayName: 'Identity', description: 'Optional individual or business identity object.', required: false }),
    ownership: Property.Json({ displayName: 'Ownership', description: 'Optional SG wallet ownership object.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idempotencyKey: string
      chain: string
      address: string
      addressTag?: string
      metadata: unknown
      identity?: unknown
      ownership?: unknown
      additionalBody?: unknown
    }
    return circleRequest(authFrom(context.auth), '/v1/addressBook/recipients', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Body') ?? {}),
      idempotencyKey: props.idempotencyKey,
      chain: props.chain,
      address: props.address,
      addressTag: props.addressTag,
      metadata: jsonObject(props.metadata, 'Metadata'),
      identity: jsonObject(props.identity, 'Identity'),
      ownership: jsonObject(props.ownership, 'Ownership'),
    }))
  },
})

const listAddressBookRecipientsAction = createAction({
  name: 'list_address_book_recipients',
  displayName: 'List Address Book Recipients',
  description: 'List Circle Stablecoin Payouts address book recipients.',
  requireAuth: true,
  props: {
    ...paginationProps,
    chain: Property.ShortText({ displayName: 'Chain', required: false }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
  },
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/addressBook/recipients', 'GET', undefined, context.propsValue as unknown as JsonObject)
  },
})

const getAddressBookRecipientAction = createAction({
  name: 'get_address_book_recipient',
  displayName: 'Get Address Book Recipient',
  description: 'Retrieve a Circle Stablecoin Payouts address book recipient by ID.',
  requireAuth: true,
  props: {
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recipientId: string }
    return circleRequest(authFrom(context.auth), `/v1/addressBook/recipients/${encodeURIComponent(props.recipientId)}`)
  },
})

const modifyAddressBookRecipientAction = createAction({
  name: 'modify_address_book_recipient',
  displayName: 'Modify Address Book Recipient',
  description: 'Modify mutable Circle address book recipient fields such as metadata or ownership details.',
  requireAuth: true,
  props: {
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
    body: Property.Json({ displayName: 'Patch Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recipientId: string; body: unknown }
    return circleRequest(authFrom(context.auth), `/v1/addressBook/recipients/${encodeURIComponent(props.recipientId)}`, 'PATCH', jsonObject(props.body, 'Patch Body'))
  },
})

const deleteAddressBookRecipientAction = createAction({
  name: 'delete_address_book_recipient',
  displayName: 'Delete Address Book Recipient',
  description: 'Delete a Circle Stablecoin Payouts address book recipient.',
  requireAuth: true,
  props: {
    recipientId: Property.ShortText({ displayName: 'Recipient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { recipientId: string }
    return circleRequest(authFrom(context.auth), `/v1/addressBook/recipients/${encodeURIComponent(props.recipientId)}`, 'DELETE')
  },
})

const createPayoutAction = createAction({
  name: 'create_payout',
  displayName: 'Create Stablecoin Payout',
  description: 'Create a Circle Stablecoin Payouts API payout to an address book recipient.',
  requireAuth: true,
  props: {
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    sourceWalletId: Property.ShortText({ displayName: 'Source Wallet ID', description: 'Optional source wallet. If omitted, Circle uses the account default source.', required: false }),
    destinationRecipientId: Property.ShortText({ displayName: 'Destination Recipient ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    currency: Property.ShortText({ displayName: 'Amount Currency', required: false }),
    toCurrency: Property.ShortText({ displayName: 'To Amount Currency', required: false }),
    purposeOfTransfer: Property.ShortText({ displayName: 'Purpose Of Transfer', description: 'Required for some Circle entities such as CIRCLE_SG.', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Payout Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idempotencyKey: string
      sourceWalletId?: string
      destinationRecipientId: string
      amount: string
      currency?: string
      toCurrency?: string
      purposeOfTransfer?: string
      additionalBody?: unknown
    }
    return circleRequest(authFrom(context.auth), '/v1/payouts', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Payout Fields') ?? {}),
      idempotencyKey: props.idempotencyKey,
      source: props.sourceWalletId ? { type: 'wallet', id: props.sourceWalletId } : undefined,
      destination: { type: 'address_book', id: props.destinationRecipientId },
      amount: cleanObject({ amount: props.amount, currency: props.currency }),
      toAmount: props.toCurrency ? { currency: props.toCurrency } : undefined,
      purposeOfTransfer: props.purposeOfTransfer,
    }))
  },
})

const listPayoutsAction = createAction({
  name: 'list_payouts',
  displayName: 'List Payouts',
  description: 'List Circle Stablecoin Payouts API payouts.',
  requireAuth: true,
  props: {
    ...paginationProps,
    source: Property.ShortText({ displayName: 'Source Wallet ID', required: false }),
    destination: Property.ShortText({ displayName: 'Destination Recipient ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from: Property.ShortText({ displayName: 'From', required: false }),
    to: Property.ShortText({ displayName: 'To', required: false }),
  },
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/payouts', 'GET', undefined, context.propsValue as unknown as JsonObject)
  },
})

const getPayoutAction = createAction({
  name: 'get_payout',
  displayName: 'Get Payout',
  description: 'Retrieve a Circle payout by ID.',
  requireAuth: true,
  props: {
    payoutId: Property.ShortText({ displayName: 'Payout ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { payoutId: string }
    return circleRequest(authFrom(context.auth), `/v1/payouts/${encodeURIComponent(props.payoutId)}`)
  },
})

const listNotificationSubscriptionsAction = createAction({
  name: 'list_notification_subscriptions',
  displayName: 'List Notification Subscriptions',
  description: 'List Circle Mint notification subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return circleRequest(authFrom(context.auth), '/v1/notifications/subscriptions')
  },
})

const createNotificationSubscriptionAction = createAction({
  name: 'create_notification_subscription',
  displayName: 'Create Notification Subscription',
  description: 'Register an HTTPS endpoint for Circle Mint AWS SNS notification delivery.',
  requireAuth: true,
  props: {
    endpoint: Property.ShortText({ displayName: 'Endpoint URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { endpoint: string }
    return circleRequest(authFrom(context.auth), '/v1/notifications/subscriptions', 'POST', { endpoint: props.endpoint })
  },
})

const deleteNotificationSubscriptionAction = createAction({
  name: 'delete_notification_subscription',
  displayName: 'Delete Notification Subscription',
  description: 'Delete a Circle Mint notification subscription by ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subscriptionId: string }
    return circleRequest(authFrom(context.auth), `/v1/notifications/subscriptions/${encodeURIComponent(props.subscriptionId)}`, 'DELETE')
  },
})

const notificationReceivedTrigger = createTrigger({
  name: 'notification_received',
  displayName: 'Notification Received',
  description: 'Receive a Circle Mint AWS SNS notification envelope. Use an upstream SNS verifier if signature enforcement is required.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    topic: Property.ShortText({ displayName: 'Topic Filter', description: 'Optional Circle notification topic to match.', required: false }),
  },
  sampleData: {
    Type: 'Notification',
    Message: '{"topic":"transfers","notificationType":"transfers","data":{"id":"uuid"}}',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { topic?: string }
    const body = (context.payload.body ?? {}) as JsonObject
    let message: unknown = body.Message
    if (typeof message === 'string') {
      try {
        message = JSON.parse(message)
      } catch {
        // Keep the raw SNS message string when the payload is not JSON.
      }
    }
    const topic = typeof message === 'object' && message && !Array.isArray(message)
      ? String((message as JsonObject).topic ?? (message as JsonObject).notificationType ?? '')
      : ''
    if (props.topic?.trim() && topic !== props.topic.trim()) return []
    return [{ ...body, parsedMessage: message, topic }]
  },
})

export const circleMint = createPiece({
  displayName: 'Circle Mint',
  description: 'Circle Mint APIs for balances, stablecoin transfers, payouts, address book recipients, deposit addresses, and notifications.',
  logoUrl: 'https://weavz.io/integrations/circle-mint.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Circle Mint API key and environment.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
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
    },
  }),
  actions: [
    getConfigurationAction,
    listBalancesAction,
    listDepositsAction,
    createDepositAddressAction,
    listDepositAddressesAction,
    createRecipientAddressAction,
    listRecipientAddressesAction,
    createTransferAction,
    listTransfersAction,
    createAddressBookRecipientAction,
    listAddressBookRecipientsAction,
    getAddressBookRecipientAction,
    modifyAddressBookRecipientAction,
    deleteAddressBookRecipientAction,
    createPayoutAction,
    listPayoutsAction,
    getPayoutAction,
    listNotificationSubscriptionsAction,
    createNotificationSubscriptionAction,
    deleteNotificationSubscriptionAction,
  ],
  triggers: [notificationReceivedTrigger],
})
