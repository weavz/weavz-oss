import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type MoralisAuth = {
  apiKey: string
  dataApiBaseUrl?: string
  streamsApiBaseUrl?: string
}

type MoralisContext = {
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

const DATA_API_BASE_URL = 'https://deep-index.moralis.io/api/v2.2'
const STREAMS_API_BASE_URL = 'https://api.moralis-streams.com'
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }

const authMarkdown = `
## Moralis API Setup

Use a Moralis API key with Data API and Streams permissions. Data API reads use \`deep-index.moralis.io/api/v2.2\`; Streams management uses \`api.moralis-streams.com\`.
`

export const moralisAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Moralis API key.',
      required: true,
    }),
    dataApiBaseUrl: Property.ShortText({
      displayName: 'Data API Base URL',
      description: 'Optional override. Defaults to https://deep-index.moralis.io/api/v2.2.',
      required: false,
    }),
    streamsApiBaseUrl: Property.ShortText({
      displayName: 'Streams API Base URL',
      description: 'Optional override. Defaults to https://api.moralis-streams.com.',
      required: false,
    }),
  },
})

function getAuth(auth: unknown): MoralisAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: MoralisAuth }).props
    : auth as MoralisAuth | undefined
  if (!value?.apiKey) throw new Error('Moralis API key is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function dataBaseUrl(auth: MoralisAuth): string {
  return normalizePublicHttpsServiceUrl(auth.dataApiBaseUrl, 'Moralis Data API base URL', DATA_API_BASE_URL)
}

function streamsBaseUrl(auth: MoralisAuth): string {
  return normalizePublicHttpsServiceUrl(auth.streamsApiBaseUrl, 'Moralis Streams API base URL', STREAMS_API_BASE_URL)
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function encodeQuery(params?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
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

async function moralisDataRequest(auth: MoralisAuth, path: string, queryParams?: Record<string, unknown>) {
  const query = encodeQuery(queryParams)
  const response = await fetch(`${dataBaseUrl(auth)}${path}${query ? `?${query}` : ''}`, {
    headers: {
      Accept: 'application/json',
      'X-API-Key': auth.apiKey,
    },
  })
  return parseResponse(response, 'Moralis Data')
}

async function moralisStreamsRequest(auth: MoralisAuth, path: string, method = 'GET', body?: JsonBody, queryParams?: Record<string, unknown>) {
  const query = encodeQuery(queryParams)
  const response = await fetch(`${streamsBaseUrl(auth)}${path}${query ? `?${query}` : ''}`, {
    method,
    headers: {
      ...JSON_HEADERS,
      'x-api-key': auth.apiKey,
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  return parseResponse(response, 'Moralis Streams')
}

function chainQueryProps(extra: Record<string, any> = {}) {
  return {
    address: Property.ShortText({ displayName: 'Wallet Address', required: true }),
    chain: Property.ShortText({
      displayName: 'Chain',
      description: 'Moralis chain value such as eth, base, polygon, bsc, arbitrum, optimism, or avalanche.',
      required: false,
      defaultValue: 'eth',
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    ...extra,
  }
}

function walletGetAction(name: string, displayName: string, description: string, pathBuilder: (address: string) => string, extra: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: chainQueryProps(extra),
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      const query = { ...props }
      delete query.address
      delete query.extraQueryParams
      return moralisDataRequest(getAuth(context.auth), pathBuilder(String(props.address)), {
        ...objectValue(props.extraQueryParams),
        ...query,
      })
    },
  })
}

const getWalletHistoryAction = walletGetAction(
  'get_wallet_history',
  'Get Wallet History',
  'Get decoded transaction history for an EVM wallet.',
  address => `/wallets/${encodeSegment(address)}/history`,
)

const getTokenBalancesAction = walletGetAction(
  'get_token_balances',
  'Get Token Balances',
  'Get ERC-20 and native token balances for an EVM wallet.',
  address => `/wallets/${encodeSegment(address)}/tokens`,
  {
    excludeSpam: Property.Checkbox({ displayName: 'Exclude Spam', required: false, defaultValue: true }),
    excludeUnverifiedContracts: Property.Checkbox({ displayName: 'Exclude Unverified Contracts', required: false }),
  },
)

const getNativeTransactionsAction = walletGetAction(
  'get_native_transactions',
  'Get Native Transactions',
  'Get raw native transactions for an EVM wallet.',
  address => `/${encodeSegment(address)}`,
)

const getTokenTransfersAction = walletGetAction(
  'get_token_transfers',
  'Get Token Transfers',
  'Get ERC-20 token transfers for an EVM wallet.',
  address => `/${encodeSegment(address)}/erc20/transfers`,
)

const getWalletNftsAction = walletGetAction(
  'get_wallet_nfts',
  'Get Wallet NFTs',
  'Get NFTs owned by an EVM wallet.',
  address => `/${encodeSegment(address)}/nft`,
  {
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'decimal',
      options: { options: [{ label: 'Decimal', value: 'decimal' }, { label: 'Hex', value: 'hex' }] },
    }),
    normalizeMetadata: Property.Checkbox({ displayName: 'Normalize Metadata', required: false, defaultValue: true }),
  },
)

const listStreamsAction = createAction({
  name: 'list_streams',
  displayName: 'List EVM Streams',
  description: 'List Moralis EVM Streams for the current project.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return moralisStreamsRequest(getAuth(context.auth), '/streams/evm', 'GET', undefined, { limit: props.limit, cursor: props.cursor })
  },
})

const createStreamAction = createAction({
  name: 'create_stream',
  displayName: 'Create EVM Stream',
  description: 'Create a Moralis EVM Stream for webhook-based monitoring.',
  requireAuth: true,
  props: {
    body: Property.Json({
      displayName: 'Stream Body',
      description: 'Official Moralis Create Stream body, including webhookUrl, chainIds, tag, description, and filters.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as { body: JsonBody }
    return moralisStreamsRequest(getAuth(context.auth), '/streams/evm', 'PUT', props.body)
  },
})

const getStreamAction = createAction({
  name: 'get_stream',
  displayName: 'Get EVM Stream',
  description: 'Get a Moralis EVM Stream by ID.',
  requireAuth: true,
  props: { streamId: Property.ShortText({ displayName: 'Stream ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { streamId: string }
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(props.streamId)}`)
  },
})

const updateStreamAction = createAction({
  name: 'update_stream',
  displayName: 'Update EVM Stream',
  description: 'Update a Moralis EVM Stream configuration.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    body: Property.Json({ displayName: 'Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { streamId: string; body: JsonBody }
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(props.streamId)}`, 'POST', props.body)
  },
})

const updateStreamStatusAction = createAction({
  name: 'update_stream_status',
  displayName: 'Update EVM Stream Status',
  description: 'Pause or resume a Moralis EVM Stream.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Paused', value: 'paused' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { streamId: string; status: string }
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(props.streamId)}/status`, 'POST', { status: props.status })
  },
})

const deleteStreamAction = createAction({
  name: 'delete_stream',
  displayName: 'Delete EVM Stream',
  description: 'Delete a Moralis EVM Stream.',
  requireAuth: true,
  props: { streamId: Property.ShortText({ displayName: 'Stream ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { streamId: string }
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(props.streamId)}`, 'DELETE')
  },
})

const duplicateStreamAction = createAction({
  name: 'duplicate_stream',
  displayName: 'Duplicate EVM Stream',
  description: 'Duplicate an existing Moralis EVM Stream.',
  requireAuth: true,
  props: { streamId: Property.ShortText({ displayName: 'Stream ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { streamId: string }
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(props.streamId)}/duplicate`, 'POST')
  },
})

const getWebhookDataByBlockAction = createAction({
  name: 'get_webhook_data_by_block',
  displayName: 'Get Webhook Data By Block',
  description: 'Preview the webhook payload Moralis would produce for a chain block and stream config.',
  requireAuth: true,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Hex chain ID, for example 0x1.',
      required: true,
    }),
    blockNumber: Property.Number({ displayName: 'Block Number', required: true }),
    body: Property.Json({
      displayName: 'Stream Config',
      description: 'Moralis stream config body including addresses, topic0, ABI, filters, and include flags.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return moralisStreamsRequest(
      getAuth(context.auth),
      `/streams/evm/${encodeSegment(String(props.chainId))}/block/${encodeSegment(String(props.blockNumber))}`,
      'POST',
      props.body as JsonBody,
    )
  },
})

const sendWebhookDataByBlockAction = createAction({
  name: 'send_webhook_data_by_block',
  displayName: 'Send Webhook Data By Block',
  description: 'Ask Moralis to replay webhook data for a specific EVM chain block to an existing stream webhook.',
  requireAuth: true,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Hex chain ID, for example 0x1.',
      required: true,
    }),
    blockNumber: Property.Number({ displayName: 'Block Number', required: true }),
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return moralisStreamsRequest(
      getAuth(context.auth),
      `/streams/evm/${encodeSegment(String(props.chainId))}/block-to-webhook/${encodeSegment(String(props.blockNumber))}/${encodeSegment(String(props.streamId))}`,
      'POST',
    )
  },
})

const listStreamAddressesAction = createAction({
  name: 'list_stream_addresses',
  displayName: 'List Stream Addresses',
  description: 'List addresses attached to a Moralis EVM Stream.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: true, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(String(props.streamId))}/address`, 'GET', undefined, {
      limit: props.limit,
      cursor: props.cursor,
    })
  },
})

const addStreamAddressAction = createAction({
  name: 'add_stream_address',
  displayName: 'Add Stream Address',
  description: 'Add one or more addresses to a Moralis EVM Stream.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    address: Property.Array({ displayName: 'Address Or Addresses', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(String(props.streamId))}/address`, 'POST', { address: props.address })
  },
})

const deleteStreamAddressAction = createAction({
  name: 'delete_stream_address',
  displayName: 'Delete Stream Address',
  description: 'Delete one or more addresses from a Moralis EVM Stream.',
  requireAuth: true,
  props: {
    streamId: Property.ShortText({ displayName: 'Stream ID', required: true }),
    address: Property.Array({ displayName: 'Address Or Addresses', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return moralisStreamsRequest(getAuth(context.auth), `/streams/evm/${encodeSegment(String(props.streamId))}/address`, 'DELETE', { address: props.address })
  },
})

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return ''
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match?.[1] ?? ''
}

const streamWebhookReceivedTrigger = createTrigger({
  name: 'stream_webhook_received',
  displayName: 'Stream Webhook Received',
  description: 'Receive Moralis Streams webhook payloads. Moralis signs x-signature with Keccak-256, which is not available in Web Crypto; validate at an upstream gateway if signature enforcement is required.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({
      value: 'Configure this trigger URL as the Moralis Stream webhook URL. This trigger parses payloads and adds a dedupe key; it does not verify x-signature.',
    }),
  },
  sampleData: { confirmed: true, txs: [{ hash: '0xabc' }], _dedupe_key: 'moralis:stream:0xabc' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const ctx = context as unknown as MoralisContext
    const body = objectValue(ctx.payload?.body) ?? {}
    const tx = Array.isArray(body.txs) ? objectValue(body.txs[0]) : undefined
    const logs = Array.isArray(body.logs) ? objectValue(body.logs[0]) : undefined
    const id = body.id ?? body.streamId ?? tx?.hash ?? logs?.transactionHash ?? headerValue(ctx.payload?.headers, 'x-signature') ?? 'event'
    const confirmed = body.confirmed === undefined ? '' : String(body.confirmed)
    return [{ ...body, _dedupe_key: `moralis:stream:${id}:${confirmed}` }]
  },
})

export const moralis = createPiece({
  displayName: 'Moralis',
  description: 'Read Moralis wallet, token, NFT, and transaction data and manage EVM Streams for onchain monitoring.',
  logoUrl: 'https://moralis.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: moralisAuth,
  actions: [
    getWalletHistoryAction,
    getTokenBalancesAction,
    getNativeTransactionsAction,
    getTokenTransfersAction,
    getWalletNftsAction,
    listStreamsAction,
    createStreamAction,
    getStreamAction,
    updateStreamAction,
    updateStreamStatusAction,
    deleteStreamAction,
    duplicateStreamAction,
    getWebhookDataByBlockAction,
    sendWebhookDataByBlockAction,
    listStreamAddressesAction,
    addStreamAddressAction,
    deleteStreamAddressAction,
  ],
  triggers: [
    streamWebhookReceivedTrigger,
  ],
})
