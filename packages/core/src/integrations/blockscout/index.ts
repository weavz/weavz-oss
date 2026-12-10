import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type BlockscoutAuth = {
  explorerUrl?: string
  apiKey?: string
}

const DEFAULT_EXPLORER_URL = 'https://eth.blockscout.com'
const PRIVATE_IPV4_RANGES = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
]

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function normalizeExplorerUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_EXPLORER_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') throw new Error('Blockscout explorer URL must start with https://.')
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('Blockscout explorer URL must not include credentials, query parameters, or fragments.')
    }
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
      throw new Error('Blockscout explorer URL must use a public host.')
    }
    if (hostname === '::1' || hostname.startsWith('[') || PRIVATE_IPV4_RANGES.some(range => range.test(hostname))) {
      throw new Error('Blockscout explorer URL must use a public host.')
    }
    return url.origin
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Blockscout')) throw error
    throw new Error('Blockscout explorer URL must be a valid URL, for example https://eth.blockscout.com.')
  }
}

function blockscoutAuth(authInput: unknown): { explorerUrl: string; apiKey?: string } {
  const auth = customAuthProps<BlockscoutAuth>(authInput, 'Blockscout authentication')
  const apiKey = typeof auth.apiKey === 'string' && auth.apiKey.trim() ? auth.apiKey.trim() : undefined
  return {
    explorerUrl: normalizeExplorerUrl(auth.explorerUrl),
    apiKey,
  }
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function encodePathPart(value: unknown, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  const segment = String(value).trim()
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function blockscoutUrl(authInput: unknown, path: string, query?: JsonObject): URL {
  const auth = blockscoutAuth(authInput)
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (!normalized.startsWith('/api/v2/')) throw new Error('Blockscout REST path must start with /api/v2/.')
  if (/%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('Blockscout REST path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${auth.explorerUrl}${normalized}`)
  if (url.origin !== auth.explorerUrl || !url.pathname.startsWith('/api/v2/')) {
    throw new Error('Blockscout REST path escaped the /api/v2 boundary.')
  }
  appendQuery(url, query)
  if (auth.apiKey) url.searchParams.set('apikey', auth.apiKey)
  return url
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function blockscoutGet(auth: unknown, path: string, query?: JsonObject): Promise<unknown> {
  const response = await fetch(blockscoutUrl(auth, path, query).toString(), {
    headers: { Accept: 'application/json' },
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Blockscout API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function nextPageQuery(value: unknown): JsonObject {
  return parseJsonObject(value, 'Next Page Params')
}

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search a Blockscout explorer for addresses, tokens, blocks, and transactions.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    nextPageParams: Property.Json({
      displayName: 'Next Page Params',
      description: 'next_page_params object returned by a previous Blockscout response.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as { query: string; nextPageParams?: unknown }
    return blockscoutGet(context.auth, '/api/v2/search', {
      q: props.query,
      ...nextPageQuery(props.nextPageParams),
    })
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List recent chain transactions with Blockscout keyset pagination.',
  requireAuth: true,
  props: {
    nextPageParams: Property.Json({ displayName: 'Next Page Params', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { nextPageParams?: unknown }
    return blockscoutGet(context.auth, '/api/v2/transactions', nextPageQuery(props.nextPageParams))
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Get transaction details by hash.',
  requireAuth: true,
  props: {
    transactionHash: Property.ShortText({ displayName: 'Transaction Hash', required: true }),
  },
  async run(context) {
    const { transactionHash } = context.propsValue as { transactionHash: string }
    return blockscoutGet(context.auth, `/api/v2/transactions/${encodePathPart(transactionHash, 'Transaction Hash')}`)
  },
})

const getAddressAction = createAction({
  name: 'get_address',
  displayName: 'Get Address',
  description: 'Get address, wallet, or contract summary information.',
  requireAuth: true,
  props: {
    addressHash: Property.ShortText({ displayName: 'Address Hash', required: true }),
  },
  async run(context) {
    const { addressHash } = context.propsValue as { addressHash: string }
    return blockscoutGet(context.auth, `/api/v2/addresses/${encodePathPart(addressHash, 'Address Hash')}`)
  },
})

const listAddressTransactionsAction = createAction({
  name: 'list_address_transactions',
  displayName: 'List Address Transactions',
  description: 'List transactions for an address using Blockscout keyset pagination.',
  requireAuth: true,
  props: {
    addressHash: Property.ShortText({ displayName: 'Address Hash', required: true }),
    nextPageParams: Property.Json({ displayName: 'Next Page Params', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { addressHash: string; nextPageParams?: unknown }
    return blockscoutGet(
      context.auth,
      `/api/v2/addresses/${encodePathPart(props.addressHash, 'Address Hash')}/transactions`,
      nextPageQuery(props.nextPageParams),
    )
  },
})

const listAddressTokenTransfersAction = createAction({
  name: 'list_address_token_transfers',
  displayName: 'List Address Token Transfers',
  description: 'List token transfers for an address.',
  requireAuth: true,
  props: {
    addressHash: Property.ShortText({ displayName: 'Address Hash', required: true }),
    token: Property.ShortText({ displayName: 'Token Contract Address', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Token Type',
      required: false,
      options: {
        options: [
          { label: 'ERC-20', value: 'ERC-20' },
          { label: 'ERC-721', value: 'ERC-721' },
          { label: 'ERC-1155', value: 'ERC-1155' },
        ],
      },
    }),
    nextPageParams: Property.Json({ displayName: 'Next Page Params', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { addressHash: string; token?: string; type?: string; nextPageParams?: unknown }
    return blockscoutGet(
      context.auth,
      `/api/v2/addresses/${encodePathPart(props.addressHash, 'Address Hash')}/token-transfers`,
      {
        token: props.token,
        type: props.type,
        ...nextPageQuery(props.nextPageParams),
      },
    )
  },
})

const getTokenAction = createAction({
  name: 'get_token',
  displayName: 'Get Token',
  description: 'Get token metadata by contract address.',
  requireAuth: true,
  props: {
    tokenAddress: Property.ShortText({ displayName: 'Token Contract Address', required: true }),
  },
  async run(context) {
    const { tokenAddress } = context.propsValue as { tokenAddress: string }
    return blockscoutGet(context.auth, `/api/v2/tokens/${encodePathPart(tokenAddress, 'Token Contract Address')}`)
  },
})

const listTokenTransfersAction = createAction({
  name: 'list_token_transfers',
  displayName: 'List Token Transfers',
  description: 'List transfers for a token contract.',
  requireAuth: true,
  props: {
    tokenAddress: Property.ShortText({ displayName: 'Token Contract Address', required: true }),
    nextPageParams: Property.Json({ displayName: 'Next Page Params', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { tokenAddress: string; nextPageParams?: unknown }
    return blockscoutGet(
      context.auth,
      `/api/v2/tokens/${encodePathPart(props.tokenAddress, 'Token Contract Address')}/transfers`,
      nextPageQuery(props.nextPageParams),
    )
  },
})

const getBlockAction = createAction({
  name: 'get_block',
  displayName: 'Get Block',
  description: 'Get block information by block number or hash.',
  requireAuth: true,
  props: {
    blockNumberOrHash: Property.ShortText({ displayName: 'Block Number Or Hash', required: true }),
  },
  async run(context) {
    const { blockNumberOrHash } = context.propsValue as { blockNumberOrHash: string }
    return blockscoutGet(context.auth, `/api/v2/blocks/${encodePathPart(blockNumberOrHash, 'Block Number Or Hash')}`)
  },
})

const getStatsCountersAction = createAction({
  name: 'get_stats_counters',
  displayName: 'Get Stats Counters',
  description: 'Get pre-calculated Blockscout chain counters.',
  requireAuth: true,
  props: {},
  async run(context) {
    return blockscoutGet(context.auth, '/api/v2/stats')
  },
})

const customRestGetAction = createAction({
  name: 'custom_rest_get',
  displayName: 'Custom REST GET',
  description: 'Call a read-only Blockscout REST v2 endpoint on the configured explorer.',
  requireAuth: true,
  props: {
    path: Property.ShortText({
      displayName: 'Path',
      description: 'REST v2 path beginning with /api/v2/.',
      required: true,
      defaultValue: '/api/v2/search',
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { path: string; query?: unknown }
    return blockscoutGet(context.auth, props.path, parseJsonObject(props.query, 'Query Parameters'))
  },
})

export const blockscout = createPiece({
  displayName: 'Blockscout',
  description: 'Read addresses, transactions, tokens, blocks, and stats from Blockscout EVM explorers.',
  logoUrl: 'https://weavz.io/integrations/blockscout.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Blockscout Explorer',
    description: 'Blockscout explorer URL with optional API key for instances or plans that require one.',
    required: true,
    props: {
      explorerUrl: Property.ShortText({
        displayName: 'Explorer URL',
        description: 'Explorer origin, for example https://eth.blockscout.com.',
        required: true,
        defaultValue: DEFAULT_EXPLORER_URL,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Optional API key appended as apikey when supported by the configured Blockscout endpoint.',
        required: false,
      }),
    },
  }),
  actions: [
    searchAction,
    listTransactionsAction,
    getTransactionAction,
    getAddressAction,
    listAddressTransactionsAction,
    listAddressTokenTransfersAction,
    getTokenAction,
    listTokenTransfersAction,
    getBlockAction,
    getStatsCountersAction,
    customRestGetAction,
  ],
  triggers: [],
})
