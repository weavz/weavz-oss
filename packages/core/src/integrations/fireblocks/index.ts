import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type FireblocksAuth = {
  apiKey: string
  privateKeyPem: string
  environment?: 'sandbox' | 'us' | 'eu' | 'eu2' | 'custom'
  baseUrl?: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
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
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function stringToBase64Url(value: string): string {
  return bytesToBase64Url(new TextEncoder().encode(value))
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ''))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function pkcs8PemToBytes(pem: string): Uint8Array {
  if (/BEGIN RSA PRIVATE KEY/.test(pem)) {
    throw new Error('Fireblocks private key must be PKCS#8 PEM (BEGIN PRIVATE KEY). PKCS#1 RSA PRIVATE KEY conversion is not supported in this Workers-compatible integration.')
  }
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '')
  return base64ToBytes(base64)
}

function randomNonce(length = 32): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function signRs256(privateKeyPem: string, signingInput: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8PemToBytes(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput))
  return bytesToBase64Url(new Uint8Array(signature))
}

async function fireblocksJwt(auth: FireblocksAuth, uri: string, bodyString = ''): Promise<string> {
  const iat = Math.floor(Date.now() / 1000)
  const header = { alg: 'RS256', typ: 'JWT' }
  const payload = {
    uri,
    nonce: randomNonce(),
    iat,
    exp: iat + 25,
    sub: auth.apiKey,
    bodyHash: await sha256Hex(bodyString),
  }
  const signingInput = `${stringToBase64Url(JSON.stringify(header))}.${stringToBase64Url(JSON.stringify(payload))}`
  return `${signingInput}.${await signRs256(auth.privateKeyPem, signingInput)}`
}

function baseUrl(auth: FireblocksAuth): string {
  if (auth.environment === 'custom' && auth.baseUrl?.trim()) return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Fireblocks custom base URL')
  if (auth.environment === 'sandbox') return 'https://sandbox-api.fireblocks.io'
  if (auth.environment === 'eu') return 'https://api.eu.fireblocks.io'
  if (auth.environment === 'eu2') return 'https://api.eu2.fireblocks.io'
  return 'https://api.fireblocks.io'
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

async function fireblocksRequest(auth: FireblocksAuth, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const queryPart = queryString(query)
  const uri = `/v1${path}${queryPart}`
  let bodyString = ''
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-API-Key': auth.apiKey,
  }
  if (body && method !== 'GET') {
    bodyString = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }
  headers.Authorization = `Bearer ${await fireblocksJwt(auth, uri, bodyString)}`
  const response = await fetch(`${baseUrl(auth)}${uri}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Fireblocks API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

function authFrom(contextAuth: unknown): FireblocksAuth {
  return customAuthProps<FireblocksAuth>(contextAuth, 'Fireblocks authentication')
}

const listVaultAccountsAction = createAction({
  name: 'list_vault_accounts',
  displayName: 'List Vault Accounts',
  description: 'List Fireblocks vault accounts with paginated filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    namePrefix: Property.ShortText({ displayName: 'Name Prefix', required: false }),
    assetId: Property.ShortText({ displayName: 'Asset ID', required: false }),
  },
  async run(context) {
    return fireblocksRequest(authFrom(context.auth), '/vault/accounts_paged', 'GET', undefined, context.propsValue as unknown as JsonObject)
  },
})

const createVaultAccountAction = createAction({
  name: 'create_vault_account',
  displayName: 'Create Vault Account',
  description: 'Create a Fireblocks vault account.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    hiddenOnUI: Property.Checkbox({ displayName: 'Hidden On UI', required: false, defaultValue: false }),
    autoFuel: Property.Checkbox({ displayName: 'Auto Fuel', required: false, defaultValue: false }),
    customerRefId: Property.ShortText({ displayName: 'Customer Reference ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; hiddenOnUI?: boolean; autoFuel?: boolean; customerRefId?: string }
    return fireblocksRequest(authFrom(context.auth), '/vault/accounts', 'POST', cleanObject({
      name: props.name,
      hiddenOnUI: props.hiddenOnUI,
      autoFuel: props.autoFuel,
      customerRefId: props.customerRefId,
    }))
  },
})

const getVaultAccountAction = createAction({
  name: 'get_vault_account',
  displayName: 'Get Vault Account',
  description: 'Retrieve a Fireblocks vault account by ID.',
  requireAuth: true,
  props: {
    vaultAccountId: Property.ShortText({ displayName: 'Vault Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { vaultAccountId: string }
    return fireblocksRequest(authFrom(context.auth), `/vault/accounts/${encodeURIComponent(props.vaultAccountId)}`)
  },
})

const renameVaultAccountAction = createAction({
  name: 'rename_vault_account',
  displayName: 'Rename Vault Account',
  description: 'Rename a Fireblocks vault account.',
  requireAuth: true,
  props: {
    vaultAccountId: Property.ShortText({ displayName: 'Vault Account ID', required: true }),
    name: Property.ShortText({ displayName: 'New Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { vaultAccountId: string; name: string }
    return fireblocksRequest(authFrom(context.auth), `/vault/accounts/${encodeURIComponent(props.vaultAccountId)}`, 'PUT', { name: props.name })
  },
})

const createVaultWalletAction = createAction({
  name: 'create_vault_wallet',
  displayName: 'Create Vault Wallet',
  description: 'Create a wallet for a specific asset in a Fireblocks vault account.',
  requireAuth: true,
  props: {
    vaultAccountId: Property.ShortText({ displayName: 'Vault Account ID', required: true }),
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    eosAccountName: Property.ShortText({ displayName: 'EOS Account Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { vaultAccountId: string; assetId: string; eosAccountName?: string }
    return fireblocksRequest(authFrom(context.auth), `/vault/accounts/${encodeURIComponent(props.vaultAccountId)}/${encodeURIComponent(props.assetId)}`, 'POST', cleanObject({
      eosAccountName: props.eosAccountName,
    }))
  },
})

const createDepositAddressAction = createAction({
  name: 'create_deposit_address',
  displayName: 'Create Deposit Address',
  description: 'Create a new deposit address for a Fireblocks UTXO or tag/memo vault wallet asset.',
  requireAuth: true,
  props: {
    vaultAccountId: Property.ShortText({ displayName: 'Vault Account ID', required: true }),
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    customerRefId: Property.ShortText({ displayName: 'Customer Reference ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      vaultAccountId: string
      assetId: string
      description?: string
      customerRefId?: string
    }
    return fireblocksRequest(authFrom(context.auth), `/vault/accounts/${encodeURIComponent(props.vaultAccountId)}/${encodeURIComponent(props.assetId)}/addresses`, 'POST', cleanObject({
      description: props.description,
      customerRefId: props.customerRefId,
    }))
  },
})

const listExternalWalletsAction = createAction({
  name: 'list_external_wallets',
  displayName: 'List External Wallets',
  description: 'List Fireblocks whitelisted external wallets.',
  requireAuth: true,
  props: {},
  async run(context) {
    return fireblocksRequest(authFrom(context.auth), '/external_wallets')
  },
})

const createExternalWalletAction = createAction({
  name: 'create_external_wallet',
  displayName: 'Create External Wallet',
  description: 'Create a Fireblocks whitelisted external wallet.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    customerRefId: Property.ShortText({ displayName: 'Customer Reference ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; customerRefId?: string }
    return fireblocksRequest(authFrom(context.auth), '/external_wallets', 'POST', cleanObject({
      name: props.name,
      customerRefId: props.customerRefId,
    }))
  },
})

const getExternalWalletAction = createAction({
  name: 'get_external_wallet',
  displayName: 'Get External Wallet',
  description: 'Retrieve a Fireblocks external wallet by ID.',
  requireAuth: true,
  props: {
    walletId: Property.ShortText({ displayName: 'Wallet ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { walletId: string }
    return fireblocksRequest(authFrom(context.auth), `/external_wallets/${encodeURIComponent(props.walletId)}`)
  },
})

const deleteExternalWalletAction = createAction({
  name: 'delete_external_wallet',
  displayName: 'Delete External Wallet',
  description: 'Delete a Fireblocks external wallet by ID.',
  requireAuth: true,
  props: {
    walletId: Property.ShortText({ displayName: 'Wallet ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { walletId: string }
    return fireblocksRequest(authFrom(context.auth), `/external_wallets/${encodeURIComponent(props.walletId)}`, 'DELETE')
  },
})

const addExternalWalletAssetAction = createAction({
  name: 'add_external_wallet_asset',
  displayName: 'Add External Wallet Asset',
  description: 'Add an asset address to a Fireblocks external wallet.',
  requireAuth: true,
  props: {
    walletId: Property.ShortText({ displayName: 'Wallet ID', required: true }),
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: true }),
    tag: Property.ShortText({ displayName: 'Tag / Memo', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      walletId: string
      assetId: string
      address: string
      tag?: string
      additionalBody?: unknown
    }
    return fireblocksRequest(authFrom(context.auth), `/external_wallets/${encodeURIComponent(props.walletId)}/${encodeURIComponent(props.assetId)}`, 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Body') ?? {}),
      address: props.address,
      tag: props.tag,
    }))
  },
})

const deleteExternalWalletAssetAction = createAction({
  name: 'delete_external_wallet_asset',
  displayName: 'Delete External Wallet Asset',
  description: 'Delete an asset from a Fireblocks external wallet.',
  requireAuth: true,
  props: {
    walletId: Property.ShortText({ displayName: 'Wallet ID', required: true }),
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { walletId: string; assetId: string }
    return fireblocksRequest(authFrom(context.auth), `/external_wallets/${encodeURIComponent(props.walletId)}/${encodeURIComponent(props.assetId)}`, 'DELETE')
  },
})

const listTransactionsAction = createAction({
  name: 'list_transactions',
  displayName: 'List Transactions',
  description: 'List Fireblocks transaction history with paginated filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    txHash: Property.ShortText({ displayName: 'Transaction Hash', required: false }),
    assets: Property.ShortText({ displayName: 'Assets', description: 'Optional comma-separated Fireblocks asset IDs.', required: false }),
    sourceType: Property.ShortText({ displayName: 'Source Type', required: false }),
    sourceId: Property.ShortText({ displayName: 'Source ID', required: false }),
    destType: Property.ShortText({ displayName: 'Destination Type', required: false }),
    destId: Property.ShortText({ displayName: 'Destination ID', required: false }),
  },
  async run(context) {
    return fireblocksRequest(authFrom(context.auth), '/transactions', 'GET', undefined, context.propsValue as unknown as JsonObject)
  },
})

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create a Fireblocks transaction through the provider-hosted transaction lifecycle.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    sourceType: Property.ShortText({ displayName: 'Source Type', description: 'For example VAULT_ACCOUNT.', required: true }),
    sourceId: Property.ShortText({ displayName: 'Source ID', required: true }),
    destinationType: Property.ShortText({ displayName: 'Destination Type', description: 'For example VAULT_ACCOUNT or EXTERNAL_WALLET.', required: true }),
    destinationId: Property.ShortText({ displayName: 'Destination ID', required: true }),
    operation: Property.ShortText({ displayName: 'Operation', required: false, defaultValue: 'TRANSFER' }),
    note: Property.ShortText({ displayName: 'Note', required: false }),
    externalTxId: Property.ShortText({ displayName: 'External Transaction ID', required: false }),
    customerRefId: Property.ShortText({ displayName: 'Customer Reference ID', required: false }),
    extraParameters: Property.Json({ displayName: 'Extra Parameters', required: false }),
    additionalBody: Property.Json({ displayName: 'Additional Transaction Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      assetId: string
      amount: string
      sourceType: string
      sourceId: string
      destinationType: string
      destinationId: string
      operation?: string
      note?: string
      externalTxId?: string
      customerRefId?: string
      extraParameters?: unknown
      additionalBody?: unknown
    }
    return fireblocksRequest(authFrom(context.auth), '/transactions', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Transaction Fields') ?? {}),
      assetId: props.assetId,
      amount: props.amount,
      source: { type: props.sourceType, id: props.sourceId },
      destination: { type: props.destinationType, id: props.destinationId },
      operation: props.operation || 'TRANSFER',
      note: props.note,
      externalTxId: props.externalTxId,
      customerRefId: props.customerRefId,
      extraParameters: jsonObject(props.extraParameters, 'Extra Parameters'),
    }))
  },
})

const getTransactionAction = createAction({
  name: 'get_transaction',
  displayName: 'Get Transaction',
  description: 'Retrieve a Fireblocks transaction by Fireblocks transaction ID.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { transactionId: string }
    return fireblocksRequest(authFrom(context.auth), `/transactions/${encodeURIComponent(props.transactionId)}`)
  },
})

const getTransactionByExternalIdAction = createAction({
  name: 'get_transaction_by_external_id',
  displayName: 'Get Transaction By External ID',
  description: 'Retrieve a Fireblocks transaction by external transaction ID.',
  requireAuth: true,
  props: {
    externalTxId: Property.ShortText({ displayName: 'External Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { externalTxId: string }
    return fireblocksRequest(authFrom(context.auth), `/transactions/external_tx_id/${encodeURIComponent(props.externalTxId)}`)
  },
})

const cancelTransactionAction = createAction({
  name: 'cancel_transaction',
  displayName: 'Cancel Transaction',
  description: 'Cancel a Fireblocks transaction when its current lifecycle status allows cancellation.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { transactionId: string }
    return fireblocksRequest(authFrom(context.auth), `/transactions/${encodeURIComponent(props.transactionId)}/cancel`, 'POST', {})
  },
})

const freezeTransactionAction = createAction({
  name: 'freeze_transaction',
  displayName: 'Freeze Transaction',
  description: 'Freeze a Fireblocks transaction when the provider lifecycle allows it.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { transactionId: string }
    return fireblocksRequest(authFrom(context.auth), `/transactions/${encodeURIComponent(props.transactionId)}/freeze`, 'POST', {})
  },
})

const unfreezeTransactionAction = createAction({
  name: 'unfreeze_transaction',
  displayName: 'Unfreeze Transaction',
  description: 'Unfreeze a Fireblocks transaction when the provider lifecycle allows it.',
  requireAuth: true,
  props: {
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { transactionId: string }
    return fireblocksRequest(authFrom(context.auth), `/transactions/${encodeURIComponent(props.transactionId)}/unfreeze`, 'POST', {})
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Fireblocks workspace webhook events. Verify Fireblocks webhook signatures upstream if your workspace requires signature enforcement.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: {
    type: 'TRANSACTION_STATUS_UPDATED',
    data: { id: 'tx-id', status: 'COMPLETED' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const body = (context.payload.body ?? {}) as JsonObject
    const eventType = String(body.type ?? body.eventType ?? '')
    if (props.eventType?.trim() && eventType !== props.eventType.trim()) return []
    return [{ ...body, eventType }]
  },
})

export const fireblocks = createPiece({
  displayName: 'Fireblocks',
  description: 'Fireblocks custody APIs for vaults, external wallets, provider-hosted transaction lifecycle, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/fireblocks.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Fireblocks API key plus PKCS#8 private key used for RS256 JWT request signing.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      privateKeyPem: PieceAuth.SecretText({ displayName: 'PKCS#8 Private Key PEM', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: {
          options: [
            { label: 'Sandbox US', value: 'sandbox' },
            { label: 'Production US', value: 'us' },
            { label: 'Production EU', value: 'eu' },
            { label: 'Production EU2', value: 'eu2' },
            { label: 'Custom Base URL', value: 'custom' },
          ],
        },
      }),
      baseUrl: Property.ShortText({ displayName: 'Custom Base URL', description: 'Only used when Environment is Custom Base URL.', required: false }),
    },
  }),
  actions: [
    listVaultAccountsAction,
    createVaultAccountAction,
    getVaultAccountAction,
    renameVaultAccountAction,
    createVaultWalletAction,
    createDepositAddressAction,
    listExternalWalletsAction,
    createExternalWalletAction,
    getExternalWalletAction,
    deleteExternalWalletAction,
    addExternalWalletAssetAction,
    deleteExternalWalletAssetAction,
    listTransactionsAction,
    createTransactionAction,
    getTransactionAction,
    getTransactionByExternalIdAction,
    cancelTransactionAction,
    freezeTransactionAction,
    unfreezeTransactionAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
