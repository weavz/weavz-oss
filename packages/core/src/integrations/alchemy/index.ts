import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AlchemyAuth = {
  apiKey: string
  notifyAuthToken?: string
  dashboardApiBaseUrl?: string
}

type AlchemyContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  payload?: {
    headers?: Record<string, string>
    body?: unknown
    rawBody?: string
  }
  store?: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
  webhookUrl?: string
}

type JsonBody = Record<string, unknown> | unknown[]

const DASHBOARD_API_BASE_URL = 'https://dashboard.alchemy.com/api'
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }

const authMarkdown = `
## Alchemy API Setup

Use an Alchemy API key for chain/Data API calls, including broadcasting pre-signed transactions. Add the Notify Auth Token from the Alchemy Webhooks dashboard only when managing Notify webhooks.
`

export const alchemyAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Alchemy API key for chain RPC and Data API calls.',
      required: true,
    }),
    notifyAuthToken: PieceAuth.SecretText({
      displayName: 'Notify Auth Token',
      description: 'Optional Alchemy Notify Auth Token for webhook management actions.',
      required: false,
    }),
    dashboardApiBaseUrl: Property.ShortText({
      displayName: 'Notify API Base URL',
      description: 'Optional override. Defaults to https://dashboard.alchemy.com/api.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await alchemyRpc(getAuth(auth), 'eth-mainnet', 'eth_blockNumber', [])
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Alchemy API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): AlchemyAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: AlchemyAuth }).props
    : auth as AlchemyAuth | undefined
  if (!value?.apiKey) throw new Error('Alchemy API key is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function networkUrl(network: string, apiKey: string): string {
  return `https://${network}.g.alchemy.com/v2/${encodeURIComponent(apiKey)}`
}

function notifyBaseUrl(auth: AlchemyAuth): string {
  return (auth.dashboardApiBaseUrl || DASHBOARD_API_BASE_URL).replace(/\/+$/, '')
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

async function alchemyRpc(auth: AlchemyAuth, network: string, method: string, params: unknown[] | Record<string, unknown> = []) {
  const response = await fetch(networkUrl(network, auth.apiKey), {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'weavz', method, params }),
  })
  const body = await parseResponse(response, 'Alchemy')
  const error = objectValue(body)?.error
  if (error) throw new Error(`Alchemy RPC error: ${JSON.stringify(error)}`)
  return body
}

function requireNotifyToken(auth: AlchemyAuth): string {
  if (!auth.notifyAuthToken) throw new Error('Alchemy Notify Auth Token is required for this action.')
  return auth.notifyAuthToken
}

async function notifyRequest(auth: AlchemyAuth, path: string, method = 'GET', body?: JsonBody, queryParams?: Record<string, unknown>) {
  const query = queryParams ? encodeQuery(queryParams) : ''
  const response = await fetch(`${notifyBaseUrl(auth)}${path}${query ? `?${query}` : ''}`, {
    method,
    headers: {
      ...JSON_HEADERS,
      'X-Alchemy-Token': requireNotifyToken(auth),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  return parseResponse(response, 'Alchemy Notify')
}

function networkProp() {
  return Property.ShortText({
    displayName: 'Network',
    description: 'Alchemy network slug such as eth-mainnet, base-mainnet, polygon-mainnet, arb-mainnet, or opt-mainnet.',
    required: true,
    defaultValue: 'eth-mainnet',
  })
}

const getAssetTransfersAction = createAction({
  name: 'get_asset_transfers',
  displayName: 'Get Asset Transfers',
  description: 'Fetch historical transfers for an address or block range with alchemy_getAssetTransfers.',
  requireAuth: true,
  props: {
    network: networkProp(),
    fromAddress: Property.ShortText({ displayName: 'From Address', required: false }),
    toAddress: Property.ShortText({ displayName: 'To Address', required: false }),
    fromBlock: Property.ShortText({ displayName: 'From Block', required: false, defaultValue: '0x0' }),
    toBlock: Property.ShortText({ displayName: 'To Block', required: false, defaultValue: 'latest' }),
    category: Property.Array({
      displayName: 'Categories',
      description: 'Transfer categories such as external, internal, erc20, erc721, erc1155, specialnft.',
      required: false,
    }),
    maxCount: Property.ShortText({ displayName: 'Max Count', required: false, defaultValue: '0x32' }),
    pageKey: Property.ShortText({ displayName: 'Page Key', required: false }),
    withMetadata: Property.Checkbox({ displayName: 'Include Metadata', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return alchemyRpc(getAuth(context.auth), String(props.network), 'alchemy_getAssetTransfers', [{
      fromBlock: props.fromBlock || '0x0',
      toBlock: props.toBlock || 'latest',
      fromAddress: props.fromAddress,
      toAddress: props.toAddress,
      category: Array.isArray(props.category) && props.category.length ? props.category : ['external', 'erc20', 'erc721', 'erc1155'],
      maxCount: props.maxCount || '0x32',
      pageKey: props.pageKey,
      withMetadata: props.withMetadata !== false,
    }])
  },
})

const getTokenBalancesAction = createAction({
  name: 'get_token_balances',
  displayName: 'Get Token Balances',
  description: 'Get ERC-20 token balances for a wallet.',
  requireAuth: true,
  props: {
    network: networkProp(),
    address: Property.ShortText({ displayName: 'Address', required: true }),
    tokenContracts: Property.Array({
      displayName: 'Token Contracts',
      description: 'Optional token contract addresses. Leave blank for erc20 token discovery.',
      required: false,
    }),
    pageKey: Property.ShortText({ displayName: 'Page Key', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const options = props.pageKey ? { pageKey: props.pageKey } : undefined
    const tokenSpec = Array.isArray(props.tokenContracts) && props.tokenContracts.length ? props.tokenContracts : 'erc20'
    return alchemyRpc(getAuth(context.auth), String(props.network), 'alchemy_getTokenBalances', [props.address, tokenSpec, options].filter(hasValue))
  },
})

const getTokenMetadataAction = createAction({
  name: 'get_token_metadata',
  displayName: 'Get Token Metadata',
  description: 'Get metadata for an ERC-20 token contract.',
  requireAuth: true,
  props: {
    network: networkProp(),
    contractAddress: Property.ShortText({ displayName: 'Contract Address', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return alchemyRpc(getAuth(context.auth), String(props.network), 'alchemy_getTokenMetadata', [props.contractAddress])
  },
})

const getTransactionReceiptsAction = createAction({
  name: 'get_transaction_receipts',
  displayName: 'Get Transaction Receipts',
  description: 'Get transaction receipts for a block by hash or number.',
  requireAuth: true,
  props: {
    network: networkProp(),
    blockHash: Property.ShortText({ displayName: 'Block Hash', required: false }),
    blockNumber: Property.ShortText({ displayName: 'Block Number/Tag', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return alchemyRpc(getAuth(context.auth), String(props.network), 'alchemy_getTransactionReceipts', [{
      blockHash: props.blockHash,
      blockNumber: props.blockNumber,
    }])
  },
})

const sendRawTransactionAction = createAction({
  name: 'send_raw_transaction',
  displayName: 'Send Raw Transaction',
  description: 'Broadcast a pre-signed EVM transaction through Alchemy eth_sendRawTransaction. Weavz does not sign transactions or store private keys.',
  requireAuth: true,
  props: {
    network: networkProp(),
    signedTransaction: Property.LongText({
      displayName: 'Signed Transaction Hex',
      description: '0x-prefixed RLP-encoded signed transaction.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return alchemyRpc(getAuth(context.auth), String(props.network), 'eth_sendRawTransaction', [props.signedTransaction])
  },
})

const ethReadRpcAction = createAction({
  name: 'call_read_rpc',
  displayName: 'Call RPC Method',
  description: 'Call an Alchemy JSON-RPC method with explicit params. Provider-supported write and broadcast methods require already-signed payloads when applicable; Weavz does not hold private keys.',
  requireAuth: true,
  props: {
    network: networkProp(),
    method: Property.ShortText({ displayName: 'RPC Method', required: true, defaultValue: 'eth_getBalance' }),
    params: Property.Json({ displayName: 'Params', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const params = Array.isArray(props.params) ? props.params : props.params ? [props.params] : []
    return alchemyRpc(getAuth(context.auth), String(props.network), String(props.method), params)
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Alchemy Notify webhooks for the team.',
  requireAuth: true,
  props: {},
  async run(context) {
    return notifyRequest(getAuth(context.auth), '/team-webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create an Alchemy Notify webhook from the official API payload.',
  requireAuth: true,
  props: {
    body: Property.Json({
      displayName: 'Webhook Body',
      description: 'Official Create webhook request body, for example network, webhook_type, webhook_url, and addresses.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonBody }
    return notifyRequest(getAuth(context.auth), '/create-webhook', 'POST', props.body)
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update an Alchemy Notify webhook status, name, URL, or supported fields.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Update Body', description: 'Official Update webhook request body including webhook_id.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonBody }
    return notifyRequest(getAuth(context.auth), '/update-webhook', 'PUT', props.body)
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete an Alchemy Notify webhook.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string }
    return notifyRequest(getAuth(context.auth), '/delete-webhook', 'DELETE', undefined, { webhook_id: props.webhookId })
  },
})

const listWebhookAddressesAction = createAction({
  name: 'list_webhook_addresses',
  displayName: 'List Webhook Addresses',
  description: 'List addresses subscribed to an Address Activity webhook.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    pageKey: Property.ShortText({ displayName: 'Page Key', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return notifyRequest(getAuth(context.auth), '/webhook-addresses', 'GET', undefined, {
      webhook_id: props.webhookId,
      limit: props.limit,
      pageKey: props.pageKey,
      after: props.after,
    })
  },
})

const updateWebhookAddressesAction = createAction({
  name: 'update_webhook_addresses',
  displayName: 'Add Or Remove Webhook Addresses',
  description: 'Add or remove addresses for an Alchemy Address Activity webhook.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    addressesToAdd: Property.Array({ displayName: 'Addresses To Add', required: false }),
    addressesToRemove: Property.Array({ displayName: 'Addresses To Remove', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return notifyRequest(getAuth(context.auth), '/update-webhook-addresses', 'PATCH', {
      webhook_id: props.webhookId,
      addresses_to_add: props.addressesToAdd,
      addresses_to_remove: props.addressesToRemove,
    })
  },
})

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return ''
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match?.[1] ?? ''
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return bytesToHex(new Uint8Array(signature))
}

async function verifyAlchemySignature(payload: AlchemyContext['payload'], signingKey?: string): Promise<boolean> {
  if (!signingKey) return true
  const signature = headerValue(payload?.headers, 'x-alchemy-signature').toLowerCase()
  const rawBody = typeof payload?.rawBody === 'string' ? payload.rawBody : typeof payload?.body === 'string' ? payload.body : ''
  if (!signature || !rawBody) throw new Error('Alchemy signature verification requires x-alchemy-signature and rawBody.')
  const expected = await hmacSha256Hex(signingKey, rawBody)
  return timingSafeEqual(expected.toLowerCase(), signature)
}

function webhookBody(payload: AlchemyContext['payload']): Record<string, unknown> {
  return objectValue(payload?.body) ?? {}
}

function webhookDedupeKey(body: Record<string, unknown>, headers: Record<string, string> | undefined): string {
  const event = objectValue(body.event) ?? body
  const activity = Array.isArray(event.activity) ? objectValue(event.activity[0]) : undefined
  const id = body.id ?? event.id ?? activity?.hash ?? activity?.transactionHash ?? headerValue(headers, 'x-alchemy-signature')
  const sequence = body.sequenceNumber ?? event.sequenceNumber ?? body.createdAt ?? event.createdAt
  return `alchemy:webhook:${id ?? 'event'}:${sequence ?? ''}`
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive and optionally verify Alchemy Notify webhook deliveries.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    signingKey: Property.ShortText({
      displayName: 'Webhook Signing Key',
      description: 'Optional Alchemy webhook signing key used to verify X-Alchemy-Signature.',
      required: false,
    }),
  },
  sampleData: { event: { activity: [{ hash: '0xabc' }] }, _dedupe_key: 'alchemy:webhook:0xabc' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const ctx = context as unknown as AlchemyContext
    const values = ctx.propsValue as { signingKey?: string }
    const valid = await verifyAlchemySignature(ctx.payload, values.signingKey)
    if (!valid) throw new Error('Invalid Alchemy webhook signature.')
    const body = webhookBody(ctx.payload)
    return [{ ...body, _dedupe_key: webhookDedupeKey(body, ctx.payload?.headers) }]
  },
})

export const alchemy = createPiece({
  displayName: 'Alchemy',
  description: 'Call Alchemy onchain Data/RPC APIs, broadcast pre-signed transactions, and manage Notify webhooks.',
  logoUrl: 'https://www.alchemy.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: alchemyAuth,
  actions: [
    getAssetTransfersAction,
    getTokenBalancesAction,
    getTokenMetadataAction,
    getTransactionReceiptsAction,
    sendRawTransactionAction,
    ethReadRpcAction,
    listWebhooksAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    listWebhookAddressesAction,
    updateWebhookAddressesAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
  ],
})
