import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type EtherscanAuth = {
  apiKey: string
  apiBaseUrl?: string
}

type EtherscanContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const BASE_URL = 'https://api.etherscan.io'

const authMarkdown = `
## Etherscan API V2 Setup

Create an Etherscan API key from the Etherscan API dashboard. API V2 uses one key across supported EVM chains; choose the chain with the \`chainid\` action property.
`

export const etherscanAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Etherscan API V2 key.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional override. Defaults to https://api.etherscan.io.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await etherscanRequest(getAuth(auth), '/v2/api', { module: 'gastracker', action: 'gasoracle', chainid: '1' })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Etherscan API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): EtherscanAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: EtherscanAuth }).props
    : auth as EtherscanAuth | undefined
  if (!value?.apiKey) throw new Error('Etherscan API key is required.')
  return value
}

function baseUrl(auth: EtherscanAuth): string {
  return normalizePublicHttpsServiceUrl(auth.apiBaseUrl, 'Etherscan API base URL', BASE_URL)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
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

function parseEtherscanText(text: string) {
  if (!text) return { success: true }
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && parsed.status === '0' && parsed.message !== 'No transactions found') {
      throw new Error(`Etherscan API error: ${parsed.result ?? parsed.message}`)
    }
    return parsed
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Etherscan API error:')) throw error
    return { body: text }
  }
}

async function etherscanRequest(auth: EtherscanAuth, path: string, params: Record<string, unknown>) {
  const response = await fetch(`${baseUrl(auth)}${path}?${encodeQuery({ ...params, apikey: auth.apiKey })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Etherscan API error (${response.status}): ${text}`)
  return parseEtherscanText(text)
}

async function etherscanPostRequest(auth: EtherscanAuth, path: string, params: Record<string, unknown>) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: encodeQuery({ ...params, apikey: auth.apiKey }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Etherscan API error (${response.status}): ${text}`)
  return parseEtherscanText(text)
}

function chainProps(extra: Record<string, any> = {}) {
  return {
    chainid: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Etherscan API V2 chain ID, for example 1 for Ethereum or 8453 for Base.',
      required: true,
      defaultValue: '1',
    }),
    ...extra,
  }
}

function pagingProps(extra: Record<string, any> = {}) {
  return chainProps({
    ...extra,
    startblock: Property.ShortText({ displayName: 'Start Block', required: false, defaultValue: '0' }),
    endblock: Property.ShortText({ displayName: 'End Block', required: false, defaultValue: '99999999' }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 50 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
  })
}

function accountAction(name: string, displayName: string, description: string, action: string, props: Record<string, any>) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as Record<string, unknown>
      return etherscanRequest(getAuth(context.auth), '/v2/api', {
        ...values,
        ...objectValue(values.extraQueryParams),
        module: 'account',
        action,
      })
    },
  })
}

const listSupportedChainsAction = createAction({
  name: 'list_supported_chains',
  displayName: 'List Supported Chains',
  description: 'List Etherscan API V2 supported chains.',
  requireAuth: true,
  props: {},
  async run(context) {
    return etherscanRequest(getAuth(context.auth), '/v2/chainlist', {})
  },
})

const getNativeBalanceAction = accountAction(
  'get_native_balance',
  'Get Native Balance',
  'Get the native coin balance for an address.',
  'balance',
  chainProps({
    address: Property.ShortText({ displayName: 'Address', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', required: false, defaultValue: 'latest' }),
  }),
)

const listNormalTransactionsAction = accountAction(
  'list_normal_transactions',
  'List Normal Transactions',
  'List normal transactions for an address.',
  'txlist',
  pagingProps({ address: Property.ShortText({ displayName: 'Address', required: true }) }),
)

const listInternalTransactionsAction = accountAction(
  'list_internal_transactions',
  'List Internal Transactions',
  'List internal transactions for an address.',
  'txlistinternal',
  pagingProps({ address: Property.ShortText({ displayName: 'Address', required: true }) }),
)

const listTokenTransfersAction = accountAction(
  'list_token_transfers',
  'List Token Transfers',
  'List ERC-20 token transfer events for an address.',
  'tokentx',
  pagingProps({
    address: Property.ShortText({ displayName: 'Address', required: true }),
    contractaddress: Property.ShortText({ displayName: 'Token Contract Address', required: false }),
  }),
)

const listNftTransfersAction = accountAction(
  'list_nft_transfers',
  'List NFT Transfers',
  'List ERC-721 NFT transfer events for an address.',
  'tokennfttx',
  pagingProps({
    address: Property.ShortText({ displayName: 'Address', required: true }),
    contractaddress: Property.ShortText({ displayName: 'NFT Contract Address', required: false }),
  }),
)

const getContractAbiAction = createAction({
  name: 'get_contract_abi',
  displayName: 'Get Contract ABI',
  description: 'Get a verified contract ABI.',
  requireAuth: true,
  props: chainProps({ address: Property.ShortText({ displayName: 'Contract Address', required: true }) }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'contract', action: 'getabi' })
  },
})

const getContractSourceAction = createAction({
  name: 'get_contract_source',
  displayName: 'Get Contract Source',
  description: 'Get verified contract source code and metadata.',
  requireAuth: true,
  props: chainProps({ address: Property.ShortText({ displayName: 'Contract Address', required: true }) }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'contract', action: 'getsourcecode' })
  },
})

const getLogsAction = createAction({
  name: 'get_logs',
  displayName: 'Get Logs',
  description: 'Get event logs by block range, address, and topics.',
  requireAuth: true,
  props: chainProps({
    fromBlock: Property.ShortText({ displayName: 'From Block', required: true }),
    toBlock: Property.ShortText({ displayName: 'To Block', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
    topic0: Property.ShortText({ displayName: 'Topic 0', required: false }),
    topic1: Property.ShortText({ displayName: 'Topic 1', required: false }),
    topic2: Property.ShortText({ displayName: 'Topic 2', required: false }),
    topic3: Property.ShortText({ displayName: 'Topic 3', required: false }),
  }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'logs', action: 'getLogs' })
  },
})

const getGasOracleAction = createAction({
  name: 'get_gas_oracle',
  displayName: 'Get Gas Oracle',
  description: 'Get current Etherscan gas oracle estimates.',
  requireAuth: true,
  props: chainProps(),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'gastracker', action: 'gasoracle' })
  },
})

const sendRawTransactionAction = createAction({
  name: 'send_raw_transaction',
  displayName: 'Send Raw Transaction',
  description: 'Broadcast a pre-signed EVM transaction through Etherscan API V2 eth_sendRawTransaction. Weavz does not sign transactions or store private keys.',
  requireAuth: true,
  props: chainProps({
    hex: Property.LongText({
      displayName: 'Signed Transaction Hex',
      description: '0x-prefixed RLP-encoded signed transaction.',
      required: true,
    }),
  }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'proxy', action: 'eth_sendRawTransaction' })
  },
})

const estimateGasAction = createAction({
  name: 'estimate_gas',
  displayName: 'Estimate Gas',
  description: 'Estimate gas for an EVM transaction object through Etherscan API V2 eth_estimateGas.',
  requireAuth: true,
  props: chainProps({
    to: Property.ShortText({ displayName: 'To Address', required: false }),
    from: Property.ShortText({ displayName: 'From Address', required: false }),
    value: Property.ShortText({ displayName: 'Value Hex', required: false }),
    data: Property.LongText({ displayName: 'Data Hex', required: false }),
    gas: Property.ShortText({ displayName: 'Gas Hex', required: false }),
    gasPrice: Property.ShortText({ displayName: 'Gas Price Hex', required: false }),
  }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'proxy', action: 'eth_estimateGas' })
  },
})

const verifySoliditySourceAction = createAction({
  name: 'verify_solidity_source',
  displayName: 'Verify Solidity Source',
  description: 'Submit Solidity source or standard JSON input for Etherscan contract verification.',
  requireAuth: true,
  props: chainProps({
    contractaddress: Property.ShortText({ displayName: 'Contract Address', required: true }),
    sourceCode: Property.LongText({ displayName: 'Source Code', required: true }),
    codeformat: Property.StaticDropdown({
      displayName: 'Code Format',
      required: true,
      defaultValue: 'solidity-single-file',
      options: { options: [
        { label: 'Solidity Single File', value: 'solidity-single-file' },
        { label: 'Solidity Standard JSON Input', value: 'solidity-standard-json-input' },
      ] },
    }),
    contractname: Property.ShortText({
      displayName: 'Contract Name',
      description: 'For standard JSON input, use source path plus contract name, such as contracts/Token.sol:Token.',
      required: true,
    }),
    compilerversion: Property.ShortText({
      displayName: 'Compiler Version',
      description: 'Compiler version string accepted by Etherscan, such as v0.8.24+commit.e11b9ed9.',
      required: true,
    }),
    optimizationUsed: Property.StaticDropdown({
      displayName: 'Optimization Used',
      required: true,
      defaultValue: '0',
      options: { options: [{ label: 'No', value: '0' }, { label: 'Yes', value: '1' }] },
    }),
    runs: Property.Number({ displayName: 'Optimization Runs', required: false, defaultValue: 200 }),
    constructorArguments: Property.LongText({
      displayName: 'Constructor Arguments',
      description: 'ABI-encoded constructor arguments without 0x.',
      required: false,
    }),
    evmVersion: Property.ShortText({ displayName: 'EVM Version', required: false }),
    licenseType: Property.ShortText({
      displayName: 'License Type',
      description: 'Etherscan license type number, for example 3 for MIT.',
      required: false,
    }),
  }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanPostRequest(getAuth(context.auth), '/v2/api', {
      ...props,
      module: 'contract',
      action: 'verifysourcecode',
    })
  },
})

const checkVerificationStatusAction = createAction({
  name: 'check_verification_status',
  displayName: 'Check Verification Status',
  description: 'Check an Etherscan contract verification submission by GUID.',
  requireAuth: true,
  props: chainProps({
    guid: Property.ShortText({ displayName: 'GUID', required: true }),
  }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanPostRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'contract', action: 'checkverifystatus' })
  },
})

const verifyProxyContractAction = createAction({
  name: 'verify_proxy_contract',
  displayName: 'Verify Proxy Contract',
  description: 'Submit an Etherscan proxy contract verification request.',
  requireAuth: true,
  props: chainProps({
    address: Property.ShortText({ displayName: 'Proxy Contract Address', required: true }),
    expectedimplementation: Property.ShortText({ displayName: 'Expected Implementation Address', required: false }),
  }),
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return etherscanPostRequest(getAuth(context.auth), '/v2/api', { ...props, module: 'contract', action: 'verifyproxycontract' })
  },
})

function resultRecords(data: unknown): Record<string, unknown>[] {
  const result = objectValue(data)?.result
  if (Array.isArray(result)) return result.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  return []
}

function txKey(record: Record<string, unknown>): string {
  return String(record.hash ?? record.transactionHash ?? record.blockHash ?? JSON.stringify(record))
}

async function pollAccount(context: EtherscanContext, storeKey: string, action: string) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const props = context.propsValue
  const data = await etherscanRequest(getAuth(context.auth), '/v2/api', {
    ...props,
    module: 'account',
    action,
    page: 1,
    offset: props.limit || 25,
    sort: 'desc',
  })
  const records = resultRecords(data)
  const seen = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, true> = { ...(seen as Record<string, true>) }
  const events = records.filter((record) => {
    const key = txKey(record)
    next[key] = true
    return !(seen as Record<string, true>)[key]
  }).map(record => ({ ...record, _dedupe_key: `etherscan:${storeKey}:${txKey(record)}` }))
  await context.store.put(storeKey, next)
  if (!Object.keys(seen).length) return []
  return events
}

const newAddressTransactionTrigger = createTrigger({
  name: 'new_address_transaction',
  displayName: 'New Address Transaction',
  description: 'Poll Etherscan for new normal transactions on an address after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: chainProps({
    address: Property.ShortText({ displayName: 'Address', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  }),
  sampleData: { hash: '0xabc', from: '0xfrom', to: '0xto', value: '1000000000000000000' },
  async onEnable(context) {
    await context.store.put('normalTxSeen', {})
  },
  async onDisable(context) {
    await context.store.delete('normalTxSeen')
  },
  async run(context) {
    return pollAccount(context as unknown as EtherscanContext, 'normalTxSeen', 'txlist')
  },
})

const newTokenTransferTrigger = createTrigger({
  name: 'new_token_transfer',
  displayName: 'New Token Transfer',
  description: 'Poll Etherscan for new ERC-20 transfers on an address after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: chainProps({
    address: Property.ShortText({ displayName: 'Address', required: true }),
    contractaddress: Property.ShortText({ displayName: 'Token Contract Address', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  }),
  sampleData: { hash: '0xabc', tokenSymbol: 'USDC', value: '1000000' },
  async onEnable(context) {
    await context.store.put('tokenTxSeen', {})
  },
  async onDisable(context) {
    await context.store.delete('tokenTxSeen')
  },
  async run(context) {
    return pollAccount(context as unknown as EtherscanContext, 'tokenTxSeen', 'tokentx')
  },
})

const gasThresholdTrigger = createTrigger({
  name: 'gas_threshold_crossed',
  displayName: 'Gas Threshold Crossed',
  description: 'Emit when the Etherscan safe/propose/fast gas oracle crosses a threshold.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: chainProps({
    oracleField: Property.StaticDropdown({
      displayName: 'Oracle Field',
      required: true,
      defaultValue: 'ProposeGasPrice',
      options: { options: [
        { label: 'Safe Gas Price', value: 'SafeGasPrice' },
        { label: 'Propose Gas Price', value: 'ProposeGasPrice' },
        { label: 'Fast Gas Price', value: 'FastGasPrice' },
      ] },
    }),
    thresholdGwei: Property.Number({ displayName: 'Threshold Gwei', required: true }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: true,
      defaultValue: 'above',
      options: { options: [{ label: 'At or above', value: 'above' }, { label: 'At or below', value: 'below' }] },
    }),
  }),
  sampleData: { field: 'ProposeGasPrice', value: 25, thresholdGwei: 20, direction: 'above' },
  async onEnable(context) {
    await context.store.put('gasWasCrossed', false)
  },
  async onDisable(context) {
    await context.store.delete('gasWasCrossed')
  },
  async run(context) {
    const props = (context as unknown as EtherscanContext).propsValue
    const data = await etherscanRequest(getAuth((context as unknown as EtherscanContext).auth), '/v2/api', {
      chainid: props.chainid,
      module: 'gastracker',
      action: 'gasoracle',
    })
    const result = objectValue(data)?.result
    const value = Number(objectValue(result)?.[String(props.oracleField)])
    const threshold = Number(props.thresholdGwei)
    const crossed = props.direction === 'below' ? value <= threshold : value >= threshold
    const wasCrossed = Boolean(await context.store.get('gasWasCrossed'))
    await context.store.put('gasWasCrossed', crossed)
    if (!crossed || wasCrossed) return []
    return [{ field: props.oracleField, value, thresholdGwei: threshold, direction: props.direction, result, _dedupe_key: `etherscan:gas:${props.chainid}:${props.oracleField}:${value}` }]
  },
})

export const etherscan = createPiece({
  displayName: 'Etherscan',
  description: 'Use Etherscan API V2 for account, token, contract, log, gas, verification, and pre-signed transaction broadcast workflows.',
  logoUrl: 'https://etherscan.io/images/brandassets/etherscan-logo-circle.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: etherscanAuth,
  actions: [
    listSupportedChainsAction,
    getNativeBalanceAction,
    listNormalTransactionsAction,
    listInternalTransactionsAction,
    listTokenTransfersAction,
    listNftTransfersAction,
    getContractAbiAction,
    getContractSourceAction,
    getLogsAction,
    getGasOracleAction,
    sendRawTransactionAction,
    estimateGasAction,
    verifySoliditySourceAction,
    checkVerificationStatusAction,
    verifyProxyContractAction,
  ],
  triggers: [
    newAddressTransactionTrigger,
    newTokenTransferTrigger,
    gasThresholdTrigger,
  ],
})
