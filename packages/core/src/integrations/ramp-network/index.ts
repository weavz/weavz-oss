import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type RampNetworkAuth = {
  hostApiKey: string
  apiBaseUrl?: string
  appBaseUrl?: string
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
    if (hasValue(value)) params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function authFrom(contextAuth: unknown): RampNetworkAuth {
  return customAuthProps<RampNetworkAuth>(contextAuth, 'Ramp Network authentication')
}

function apiBaseUrl(auth: RampNetworkAuth): string {
  return normalizePublicHttpsServiceUrl(auth.apiBaseUrl, 'Ramp Network API base URL', 'https://api.rampnetwork.com/api')
}

function appBaseUrl(auth: RampNetworkAuth): string {
  return normalizePublicHttpsServiceUrl(auth.appBaseUrl, 'Ramp Network hosted app base URL', 'https://app.rampnetwork.com')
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

async function rampNetworkRequest(auth: RampNetworkAuth, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  let bodyString: string | undefined
  if (body && method !== 'GET') {
    bodyString = JSON.stringify(body)
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${apiBaseUrl(auth)}${path}${queryString(cleanObject({ hostApiKey: auth.hostApiKey, ...(query ?? {}) }))}`, {
    method,
    headers,
    ...(bodyString ? { body: bodyString } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Ramp Network API error (${response.status}): ${JSON.stringify(payload)}`)
  }
  return payload
}

const listOnrampAssetsAction = createAction({
  name: 'list_onramp_assets',
  displayName: 'List On-Ramp Assets',
  description: 'List Ramp Network on-ramp crypto assets and pricing data.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Fiat Currency Code', required: false }),
    userIp: Property.ShortText({ displayName: 'User IP', required: false }),
    withDisabled: Property.Checkbox({ displayName: 'Include Disabled Assets', required: false }),
  },
  async run(context) {
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/assets', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const listOfframpAssetsAction = createAction({
  name: 'list_offramp_assets',
  displayName: 'List Off-Ramp Assets',
  description: 'List Ramp Network off-ramp crypto assets and pricing data.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Fiat Currency Code', required: false }),
    userIp: Property.ShortText({ displayName: 'User IP', required: false }),
    withDisabled: Property.Checkbox({ displayName: 'Include Disabled Assets', required: false }),
  },
  async run(context) {
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/offramp/assets', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const listPaymentMethodsAction = createAction({
  name: 'list_payment_methods',
  displayName: 'List Payment Methods',
  description: 'List Ramp Network on-ramp payment methods.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Fiat Currency Code', required: false }),
    countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
  },
  async run(context) {
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/payment-methods', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const listPayoutMethodsAction = createAction({
  name: 'list_payout_methods',
  displayName: 'List Payout Methods',
  description: 'List Ramp Network off-ramp payout methods.',
  requireAuth: true,
  props: {
    currencyCode: Property.ShortText({ displayName: 'Fiat Currency Code', required: false }),
    countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
  },
  async run(context) {
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/payout-methods', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const listFiatCurrenciesAction = createAction({
  name: 'list_fiat_currencies',
  displayName: 'List Fiat Currencies',
  description: 'List Ramp Network fiat currencies, optionally filtered by country.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
  },
  async run(context) {
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/currencies', 'GET', undefined, cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const createOnrampQuoteAction = createAction({
  name: 'create_onramp_quote',
  displayName: 'Create On-Ramp Quote',
  description: 'Create a Ramp Network on-ramp quote across available payment methods.',
  requireAuth: true,
  props: {
    cryptoAssetSymbol: Property.ShortText({ displayName: 'Crypto Asset Symbol', required: true, defaultValue: 'ETH_ETH' }),
    fiatValue: Property.Number({ displayName: 'Fiat Value', required: true }),
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: true, defaultValue: 'USD' }),
    additionalBody: Property.Json({ displayName: 'Additional Quote Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cryptoAssetSymbol: string; fiatValue: number; fiatCurrency: string; additionalBody?: unknown }
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/onramp/quote/all', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Quote Fields') ?? {}),
      cryptoAssetSymbol: props.cryptoAssetSymbol,
      fiatValue: props.fiatValue,
      fiatCurrency: props.fiatCurrency,
    }))
  },
})

const createOfframpQuoteAction = createAction({
  name: 'create_offramp_quote',
  displayName: 'Create Off-Ramp Quote',
  description: 'Create a Ramp Network off-ramp quote across available payout methods.',
  requireAuth: true,
  props: {
    cryptoAssetSymbol: Property.ShortText({ displayName: 'Crypto Asset Symbol', required: true, defaultValue: 'ETH_ETH' }),
    fiatValue: Property.Number({ displayName: 'Fiat Value', required: true }),
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: true, defaultValue: 'USD' }),
    additionalBody: Property.Json({ displayName: 'Additional Quote Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cryptoAssetSymbol: string; fiatValue: number; fiatCurrency: string; additionalBody?: unknown }
    return rampNetworkRequest(authFrom(context.auth), '/host-api/v3/offramp/quote/all', 'POST', cleanObject({
      ...(jsonObject(props.additionalBody, 'Additional Quote Fields') ?? {}),
      cryptoAssetSymbol: props.cryptoAssetSymbol,
      fiatValue: props.fiatValue,
      fiatCurrency: props.fiatCurrency,
    }))
  },
})

const getOfframpSaleAction = createAction({
  name: 'get_offramp_sale',
  displayName: 'Get Off-Ramp Sale',
  description: 'Retrieve a Ramp Network off-ramp sale by sale ID and sale secret from webhook or SDK context.',
  requireAuth: true,
  props: {
    saleId: Property.ShortText({ displayName: 'Sale ID', required: true }),
    secret: Property.ShortText({ displayName: 'Sale Secret', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { saleId: string; secret: string }
    return rampNetworkRequest(authFrom(context.auth), `/host-api/offramp/sale/${encodeURIComponent(props.saleId)}`, 'GET', undefined, { secret: props.secret })
  },
})

const buildWidgetUrlAction = createAction({
  name: 'build_widget_url',
  displayName: 'Build Widget URL',
  description: 'Build a Ramp Network hosted widget URL with on-ramp or off-ramp configuration parameters.',
  requireAuth: true,
  props: {
    defaultMode: Property.StaticDropdown({
      displayName: 'Default Mode',
      required: false,
      options: {
        options: [
          { label: 'On-Ramp', value: 'ONRAMP' },
          { label: 'Off-Ramp', value: 'OFFRAMP' },
        ],
      },
    }),
    swapAsset: Property.ShortText({ displayName: 'On-Ramp Asset', description: 'For example ETH_ETH.', required: false }),
    offrampAsset: Property.ShortText({ displayName: 'Off-Ramp Asset', description: 'For example ETH_ETH.', required: false }),
    fiatCurrency: Property.ShortText({ displayName: 'Fiat Currency', required: false }),
    fiatValue: Property.Number({ displayName: 'Fiat Value', required: false }),
    userAddress: Property.ShortText({ displayName: 'User Wallet Address', required: false }),
    webhookStatusUrl: Property.ShortText({ displayName: 'On-Ramp Webhook URL', required: false }),
    offrampWebhookV3Url: Property.ShortText({ displayName: 'Off-Ramp Webhook V3 URL', required: false }),
    selectedCountryCode: Property.ShortText({ displayName: 'Selected Country Code', required: false }),
    variant: Property.ShortText({ displayName: 'Variant', required: false }),
    additionalParams: Property.Json({ displayName: 'Additional URL Params', required: false }),
  },
  async run(context) {
    const auth = authFrom(context.auth)
    const props = context.propsValue as unknown as {
      defaultMode?: string
      swapAsset?: string
      offrampAsset?: string
      fiatCurrency?: string
      fiatValue?: number
      userAddress?: string
      webhookStatusUrl?: string
      offrampWebhookV3Url?: string
      selectedCountryCode?: string
      variant?: string
      additionalParams?: unknown
    }
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(cleanObject({
      ...(jsonObject(props.additionalParams, 'Additional URL Params') ?? {}),
      hostApiKey: auth.hostApiKey,
      defaultMode: props.defaultMode,
      swapAsset: props.swapAsset,
      offrampAsset: props.offrampAsset,
      fiatCurrency: props.fiatCurrency,
      fiatValue: props.fiatValue,
      userAddress: props.userAddress,
      webhookStatusUrl: props.webhookStatusUrl,
      offrampWebhookV3Url: props.offrampWebhookV3Url,
      selectedCountryCode: props.selectedCountryCode,
      variant: props.variant,
    }))) {
      params.set(key, String(value))
    }
    return { url: `${appBaseUrl(auth)}/?${params.toString()}` }
  },
})

function rampWebhookTrigger(name: string, displayName: string, description: string, mode?: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
    },
    sampleData: {
      type: 'CREATED',
      purchase: { id: 'purchase-id' },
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
      const payloadMode = String(body.mode ?? '')
      if (mode && payloadMode && payloadMode !== mode) return []
      if (props.eventType?.trim() && eventType !== props.eventType.trim()) return []
      return [{ ...body, eventType, mode: payloadMode || mode }]
    },
  })
}

const webhookEventTrigger = rampWebhookTrigger(
  'webhook_event',
  'Webhook Event',
  'Receive Ramp Network hosted-app webhook callbacks configured with webhookStatusUrl or offrampWebhookV3Url.',
)

const onrampPurchaseStatusTrigger = rampWebhookTrigger(
  'onramp_purchase_status',
  'On-Ramp Purchase Status',
  'Receive Ramp Network on-ramp purchase status webhook callbacks.',
)

const offrampSaleStatusTrigger = rampWebhookTrigger(
  'offramp_sale_status',
  'Off-Ramp Sale Status',
  'Receive Ramp Network off-ramp sale status webhook callbacks.',
  'OFFRAMP',
)

export const rampNetwork = createPiece({
  displayName: 'Ramp Network',
  description: 'Ramp Network hosted on-ramp and off-ramp assets, quotes, widget URLs, sale lookup, and lifecycle webhooks.',
  logoUrl: 'https://weavz.io/integrations/ramp-network.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Ramp Network hostApiKey for hosted app and Host API v3 requests.',
    required: true,
    props: {
      hostApiKey: PieceAuth.SecretText({ displayName: 'Host API Key', required: true }),
      apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', description: 'Defaults to https://api.rampnetwork.com/api.', required: false }),
      appBaseUrl: Property.ShortText({ displayName: 'Hosted App Base URL', description: 'Defaults to https://app.rampnetwork.com.', required: false }),
    },
  }),
  actions: [
    listOnrampAssetsAction,
    listOfframpAssetsAction,
    listPaymentMethodsAction,
    listPayoutMethodsAction,
    listFiatCurrenciesAction,
    createOnrampQuoteAction,
    createOfframpQuoteAction,
    getOfframpSaleAction,
    buildWidgetUrlAction,
  ],
  triggers: [webhookEventTrigger, onrampPurchaseStatusTrigger, offrampSaleStatusTrigger],
})
