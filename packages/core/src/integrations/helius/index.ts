import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type HeliusAuth = {
  apiKey: string
  rpcBaseUrl?: string
}

type HeliusContext = {
  payload?: {
    headers?: Record<string, string>
    body?: unknown
  }
  propsValue: Record<string, unknown>
  store?: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
  webhookUrl?: string
}

type JsonBody = Record<string, unknown> | unknown[]

const MAINNET_RPC_BASE_URL = 'https://mainnet.helius-rpc.com'
const SENDER_RPC_URL = 'https://sender.helius-rpc.com/fast'
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }

const authMarkdown = `
## Helius API Setup

Use a Helius API key for Solana RPC, DAS, Enhanced Transactions, Sender, transaction submission, and Webhooks APIs.
`

export const heliusAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Helius API key.',
      required: true,
    }),
    rpcBaseUrl: Property.ShortText({
      displayName: 'RPC Base URL',
      description: 'Optional override. Defaults to https://mainnet.helius-rpc.com.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await heliusRpc(getAuth(auth), 'getSlot', [])
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Helius API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): HeliusAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: HeliusAuth }).props
    : auth as HeliusAuth | undefined
  if (!value?.apiKey) throw new Error('Helius API key is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function baseUrl(auth: HeliusAuth): string {
  return normalizePublicHttpsServiceUrl(auth.rpcBaseUrl, 'Helius RPC base URL', MAINNET_RPC_BASE_URL)
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function encodeQuery(params: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) query.append(key, String(item))
    } else {
      query.set(key, String(value))
    }
  }
  return query.toString()
}

function urlWithKey(auth: HeliusAuth, path = '/', queryParams: Record<string, unknown> = {}): string {
  const query = encodeQuery({ ...queryParams, 'api-key': auth.apiKey })
  return `${baseUrl(auth)}${path}${query ? `?${query}` : ''}`
}

function absoluteUrlWithKey(rawUrl: string, apiKey: string): string {
  const url = new URL(rawUrl)
  url.searchParams.set('api-key', apiKey)
  return url.toString()
}

async function parseResponse(response: Response, provider: string) {
  const text = await response.text()
  if (!response.ok) throw new Error(`${provider} API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function heliusRpc(auth: HeliusAuth, method: string, params: unknown[] | Record<string, unknown> = []) {
  const response = await fetch(urlWithKey(auth), {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'weavz', method, params }),
  })
  const body = await parseResponse(response, 'Helius')
  const error = objectValue(body)?.error
  if (error) throw new Error(`Helius RPC error: ${JSON.stringify(error)}`)
  return body
}

async function heliusRpcAtUrl(auth: HeliusAuth, rawUrl: string, method: string, params: unknown[] | Record<string, unknown> = []) {
  const response = await fetch(absoluteUrlWithKey(rawUrl, auth.apiKey), {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'weavz', method, params }),
  })
  const body = await parseResponse(response, 'Helius')
  const error = objectValue(body)?.error
  if (error) throw new Error(`Helius RPC error: ${JSON.stringify(error)}`)
  return body
}

async function heliusRest(auth: HeliusAuth, path: string, method = 'GET', body?: JsonBody, queryParams: Record<string, unknown> = {}) {
  const response = await fetch(urlWithKey(auth, path, queryParams), {
    method,
    headers: JSON_HEADERS,
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  return parseResponse(response, 'Helius')
}

const getAssetAction = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get a Solana NFT, compressed NFT, or token with DAS getAsset.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', description: 'Mint address or asset ID.', required: true }),
    options: Property.Json({ displayName: 'Options', description: 'Optional DAS getAsset options.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return heliusRpc(getAuth(context.auth), 'getAsset', {
      id: props.assetId,
      options: objectValue(props.options),
    })
  },
})

const getAssetsByOwnerAction = createAction({
  name: 'get_assets_by_owner',
  displayName: 'Get Assets By Owner',
  description: 'Get Solana assets owned by a wallet with DAS getAssetsByOwner.',
  requireAuth: true,
  props: {
    ownerAddress: Property.ShortText({ displayName: 'Owner Address', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    displayOptions: Property.Json({ displayName: 'Display Options', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return heliusRpc(getAuth(context.auth), 'getAssetsByOwner', {
      ownerAddress: props.ownerAddress,
      page: props.page || 1,
      limit: props.limit || 100,
      displayOptions: objectValue(props.displayOptions),
    })
  },
})

const getTokenAccountsAction = createAction({
  name: 'get_token_accounts',
  displayName: 'Get Token Accounts',
  description: 'Get SPL token accounts owned by a wallet.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner Address', required: true }),
    mint: Property.ShortText({ displayName: 'Mint Address', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return heliusRpc(getAuth(context.auth), 'getTokenAccounts', {
      owner: props.owner,
      mint: props.mint,
      page: props.page || 1,
      limit: props.limit || 100,
    })
  },
})

const getEnhancedTransactionsAction = createAction({
  name: 'get_enhanced_transactions',
  displayName: 'Get Enhanced Transactions',
  description: 'Parse Solana transaction signatures into enhanced human-readable transaction objects.',
  requireAuth: true,
  props: {
    transactions: Property.Array({ displayName: 'Transaction Signatures', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { transactions: unknown[] }
    return heliusRest(getAuth(context.auth), '/v0/transactions', 'POST', { transactions: props.transactions })
  },
})

const getTransactionsByAddressAction = createAction({
  name: 'get_transactions_by_address',
  displayName: 'Get Transactions By Address',
  description: 'Get enhanced transaction history for a Solana address.',
  requireAuth: true,
  props: {
    address: Property.ShortText({ displayName: 'Address', required: true }),
    before: Property.ShortText({ displayName: 'Before Signature', required: false }),
    until: Property.ShortText({ displayName: 'Until Signature', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    type: Property.ShortText({ displayName: 'Transaction Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return heliusRest(getAuth(context.auth), `/v0/addresses/${encodeSegment(String(props.address))}/transactions`, 'GET', undefined, {
      before: props.before,
      until: props.until,
      limit: props.limit,
      type: props.type,
    })
  },
})

const transactionEncodingProp = Property.StaticDropdown({
  displayName: 'Encoding',
  required: false,
  defaultValue: 'base64',
  options: { options: [{ label: 'Base64', value: 'base64' }, { label: 'Base58', value: 'base58' }] },
})

function sendTransactionConfig(props: Record<string, unknown>) {
  const config: Record<string, unknown> = {}
  if (hasValue(props.encoding)) config.encoding = props.encoding
  if (hasValue(props.skipPreflight)) config.skipPreflight = props.skipPreflight
  if (hasValue(props.preflightCommitment)) config.preflightCommitment = props.preflightCommitment
  if (hasValue(props.maxRetries)) config.maxRetries = props.maxRetries
  if (hasValue(props.minContextSlot)) config.minContextSlot = props.minContextSlot
  return config
}

const sendTransactionAction = createAction({
  name: 'send_transaction',
  displayName: 'Send Transaction',
  description: 'Broadcast a fully signed Solana transaction through Helius sendTransaction. Weavz does not sign transactions or store private keys.',
  requireAuth: true,
  props: {
    transaction: Property.LongText({
      displayName: 'Signed Transaction',
      description: 'Fully signed transaction encoded as base64 or base58.',
      required: true,
    }),
    encoding: transactionEncodingProp,
    skipPreflight: Property.Checkbox({ displayName: 'Skip Preflight', required: false }),
    preflightCommitment: Property.ShortText({ displayName: 'Preflight Commitment', required: false }),
    maxRetries: Property.Number({ displayName: 'Max Retries', required: false }),
    minContextSlot: Property.Number({ displayName: 'Min Context Slot', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const config = sendTransactionConfig(props)
    const params = Object.keys(config).length ? [props.transaction, config] : [props.transaction]
    return heliusRpc(getAuth(context.auth), 'sendTransaction', params)
  },
})

const sendTransactionViaSenderAction = createAction({
  name: 'send_transaction_via_sender',
  displayName: 'Send Transaction Via Sender',
  description: 'Broadcast a fully signed Solana transaction through Helius Sender for low-latency routing. Weavz does not sign transactions or store private keys.',
  requireAuth: true,
  props: {
    senderUrl: Property.LongText({
      displayName: 'Sender URL',
      description: 'Helius Sender RPC URL. Defaults to https://sender.helius-rpc.com/fast.',
      required: true,
      defaultValue: SENDER_RPC_URL,
    }),
    transaction: Property.LongText({
      displayName: 'Signed Transaction',
      description: 'Fully signed transaction encoded as base64 or base58.',
      required: true,
    }),
    encoding: transactionEncodingProp,
    skipPreflight: Property.Checkbox({ displayName: 'Skip Preflight', required: false, defaultValue: true }),
    preflightCommitment: Property.ShortText({ displayName: 'Preflight Commitment', required: false }),
    maxRetries: Property.Number({ displayName: 'Max Retries', required: false }),
    minContextSlot: Property.Number({ displayName: 'Min Context Slot', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const config = sendTransactionConfig(props)
    const params = Object.keys(config).length ? [props.transaction, config] : [props.transaction]
    return heliusRpcAtUrl(getAuth(context.auth), String(props.senderUrl || SENDER_RPC_URL), 'sendTransaction', params)
  },
})

const callReadRpcAction = createAction({
  name: 'call_read_rpc',
  displayName: 'Call RPC Method',
  description: 'Call a Helius Solana JSON-RPC method with explicit params. Provider-supported broadcast methods require fully signed payloads when applicable; Weavz does not hold private keys.',
  requireAuth: true,
  props: {
    method: Property.ShortText({ displayName: 'RPC Method', required: true, defaultValue: 'getBalance' }),
    params: Property.Json({ displayName: 'Params', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = Array.isArray(props.params) ? props.params : props.params ? [props.params] : []
    return heliusRpc(getAuth(context.auth), String(props.method), params)
  },
})

function webhookBodyProp(required = true) {
  return Property.Json({
    displayName: 'Webhook Body',
    description: 'Official Helius webhook request body.',
    required,
  })
}

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Helius webhooks for the account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return heliusRest(getAuth(context.auth), '/v0/webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Helius webhook for Solana account or transaction monitoring.',
  requireAuth: true,
  props: { body: webhookBodyProp(true) },
  async run(context) {
    const props = context.propsValue as { body: JsonBody }
    return heliusRest(getAuth(context.auth), '/v0/webhooks', 'POST', props.body)
  },
})

const getWebhookAction = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Get a Helius webhook by ID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { webhookId: string }
    return heliusRest(getAuth(context.auth), `/v0/webhooks/${encodeSegment(props.webhookId)}`)
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a Helius webhook configuration.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    body: webhookBodyProp(true),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string; body: JsonBody }
    return heliusRest(getAuth(context.auth), `/v0/webhooks/${encodeSegment(props.webhookId)}`, 'PUT', props.body)
  },
})

const toggleWebhookAction = createAction({
  name: 'toggle_webhook',
  displayName: 'Toggle Webhook',
  description: 'Enable or disable a Helius webhook.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    active: Property.Checkbox({ displayName: 'Active', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string; active: boolean }
    return heliusRest(getAuth(context.auth), `/v0/webhooks/${encodeSegment(props.webhookId)}`, 'PATCH', { active: props.active })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Helius webhook.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { webhookId: string }
    return heliusRest(getAuth(context.auth), `/v0/webhooks/${encodeSegment(props.webhookId)}`, 'DELETE')
  },
})

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return ''
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match?.[1] ?? ''
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Helius webhook deliveries and optionally require a matching Authorization header configured on the webhook.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    expectedAuthorizationHeader: Property.ShortText({
      displayName: 'Expected Authorization Header',
      description: 'Optional exact Authorization header value if you configured authHeader on the Helius webhook.',
      required: false,
    }),
  },
  sampleData: [{ signature: 'abc', type: 'TRANSFER', _dedupe_key: 'helius:webhook:abc' }],
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const ctx = context as unknown as HeliusContext
    const expected = String(ctx.propsValue.expectedAuthorizationHeader ?? '')
    if (expected && headerValue(ctx.payload?.headers, 'authorization') !== expected) {
      throw new Error('Invalid Helius webhook Authorization header.')
    }
    const body = ctx.payload?.body
    const events = Array.isArray(body) ? body : [body]
    return events.map((event, index) => {
      const object: Record<string, unknown> = objectValue(event) ?? { value: event }
      const id = object.signature ?? object.transactionSignature ?? object.account ?? object.timestamp ?? index
      return { ...object, _dedupe_key: `helius:webhook:${id}` }
    })
  },
})

export const helius = createPiece({
  displayName: 'Helius',
  description: 'Read Solana assets, submit fully signed transactions through Helius RPC/Sender, and manage Helius webhooks.',
  logoUrl: 'https://www.helius.dev/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: heliusAuth,
  actions: [
    getAssetAction,
    getAssetsByOwnerAction,
    getTokenAccountsAction,
    getEnhancedTransactionsAction,
    getTransactionsByAddressAction,
    sendTransactionAction,
    sendTransactionViaSenderAction,
    callReadRpcAction,
    listWebhooksAction,
    createWebhookAction,
    getWebhookAction,
    updateWebhookAction,
    toggleWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
  ],
})
