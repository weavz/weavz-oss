import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type AdyenAuth = {
  apiKey: string
  merchantAccount: string
  environment: 'test' | 'live'
  liveUrlPrefix?: string
}

function getBaseUrl(auth: AdyenAuth): string {
  if (auth.environment !== 'live') {
    return 'https://checkout-test.adyen.com/v71'
  }

  const prefix = auth.liveUrlPrefix?.trim()
  if (!prefix) {
    throw new Error('Adyen live Checkout API calls require the live URL prefix from Developers > API URLs > Prefix.')
  }

  if (prefix.startsWith('https://')) {
    const url = new URL(prefix)
    if (!url.hostname.endsWith('-checkout-live.adyenpayments.com')) {
      throw new Error('Adyen live URL must use the {PREFIX}-checkout-live.adyenpayments.com host.')
    }
    return `https://${url.hostname}/checkout/v71`
  }

  const normalizedPrefix = prefix.replace(/-checkout-live\.adyenpayments\.com\/?$/, '').replace(/\/$/, '')
  return `https://${normalizedPrefix}-checkout-live.adyenpayments.com/checkout/v71`
}

async function adyenRequest(
  auth: AdyenAuth,
  path: string,
  method = 'POST',
  body?: Record<string, unknown>,
  idempotencyKey?: string,
) {
  const headers: Record<string, string> = {
    'X-API-Key': auth.apiKey,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }
  if (idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = idempotencyKey.trim()
  }

  const response = await fetch(`${getBaseUrl(auth)}${path}`, {
    method,
    headers,
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) {
    throw new Error(`Adyen API error (${response.status}): ${text}`)
  }
  return data
}

const listPaymentMethodsAction = createAction({
  name: 'list_payment_methods',
  displayName: 'List Payment Methods',
  description: 'Get payment methods available for a country, currency, amount, and channel.',
  requireAuth: true,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'ISO 3166-1 alpha-2 country code, for example US or NL.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code, for example USD or EUR.', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units, for example 1000 for 10.00.', required: true }),
    shopperLocale: Property.ShortText({ displayName: 'Shopper Locale', description: 'Optional locale such as en-US or nl-NL.', required: false }),
    channel: Property.StaticDropdown({
      displayName: 'Channel',
      required: false,
      defaultValue: 'Web',
      options: {
        options: [
          { label: 'Web', value: 'Web' },
          { label: 'iOS', value: 'iOS' },
          { label: 'Android', value: 'Android' },
        ],
      },
    }),
  },
  async run(context) {
    const { countryCode, currency, amount, shopperLocale, channel } = context.propsValue as unknown as {
      countryCode: string
      currency: string
      amount: number
      shopperLocale?: string
      channel?: string
    }
    const auth = customAuthProps<AdyenAuth>(context.auth, 'Adyen authentication')
    return adyenRequest(auth, '/paymentMethods', 'POST', {
      merchantAccount: auth.merchantAccount,
      countryCode,
      amount: { currency, value: Math.floor(amount) },
      channel: channel ?? 'Web',
      ...(shopperLocale && { shopperLocale }),
    })
  },
})

const createPaymentLinkAction = createAction({
  name: 'create_payment_link',
  displayName: 'Create Payment Link',
  description: 'Create an Adyen hosted payment link without directly submitting payment details or captures.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units, for example 1000 for 10.00.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'ISO 4217 currency code.', required: true }),
    reference: Property.ShortText({ displayName: 'Reference', description: 'Merchant reference for reconciliation.', required: true }),
    description: Property.ShortText({ displayName: 'Description', description: 'Description shown to the shopper.', required: false }),
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'Optional ISO 3166-1 alpha-2 country code.', required: false }),
    returnUrl: Property.ShortText({ displayName: 'Return URL', description: 'Optional URL to return shoppers after payment.', required: false }),
    expiresAt: Property.ShortText({ displayName: 'Expires At', description: 'Optional ISO 8601 expiry datetime.', required: false }),
    shopperReference: Property.ShortText({ displayName: 'Shopper Reference', required: false }),
    shopperEmail: Property.ShortText({ displayName: 'Shopper Email', required: false }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional key to safely retry link creation.', required: false }),
  },
  async run(context) {
    const { amount, currency, reference, description, countryCode, returnUrl, expiresAt, shopperReference, shopperEmail, idempotencyKey } =
      context.propsValue as unknown as {
        amount: number
        currency: string
        reference: string
        description?: string
        countryCode?: string
        returnUrl?: string
        expiresAt?: string
        shopperReference?: string
        shopperEmail?: string
        idempotencyKey?: string
      }
    const auth = customAuthProps<AdyenAuth>(context.auth, 'Adyen authentication')
    return adyenRequest(
      auth,
      '/paymentLinks',
      'POST',
      {
        merchantAccount: auth.merchantAccount,
        amount: { currency, value: Math.floor(amount) },
        reference,
        ...(description && { description }),
        ...(countryCode && { countryCode }),
        ...(returnUrl && { returnUrl }),
        ...(expiresAt && { expiresAt }),
        ...(shopperReference && { shopperReference }),
        ...(shopperEmail && { shopperEmail }),
      },
      idempotencyKey,
    )
  },
})

const getPaymentLinkAction = createAction({
  name: 'get_payment_link',
  displayName: 'Get Payment Link',
  description: 'Get the current status and details for an Adyen payment link.',
  requireAuth: true,
  props: {
    linkId: Property.ShortText({ displayName: 'Payment Link ID', required: true }),
  },
  async run(context) {
    const { linkId } = context.propsValue as unknown as { linkId: string }
    const auth = customAuthProps<AdyenAuth>(context.auth, 'Adyen authentication')
    return adyenRequest(auth, `/paymentLinks/${encodeURIComponent(linkId)}`, 'GET')
  },
})

export const adyen = createPiece({
  displayName: 'Adyen',
  description: 'Global payments platform for payment-method discovery and hosted payment links.',
  logoUrl: 'https://weavz.io/integrations/adyen.svg',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Adyen Checkout API credentials.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your Adyen Checkout API key.', required: true }),
      merchantAccount: Property.ShortText({ displayName: 'Merchant Account', description: 'Your Adyen merchant account name.', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'test',
        options: {
          options: [
            { label: 'Test', value: 'test' },
            { label: 'Live', value: 'live' },
          ],
        },
      }),
      liveUrlPrefix: Property.ShortText({
        displayName: 'Live URL Prefix',
        description: 'Required for live. Find it in Adyen Customer Area > Developers > API URLs > Prefix.',
        required: false,
      }),
    },
  }),
  actions: [listPaymentMethodsAction, createPaymentLinkAction, getPaymentLinkAction],
  triggers: [],
})
