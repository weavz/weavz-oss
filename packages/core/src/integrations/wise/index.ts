import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.transferwise.com'

async function wiseRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Wise API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProfilesAction = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List all personal and business profiles associated with your account',
  requireAuth: true,
  props: {},
  async run(context) {
    return wiseRequest(context.auth as unknown as string, '/v1/profiles')
  },
})

const createQuoteAction = createAction({
  name: 'create_quote',
  displayName: 'Create Quote',
  description: 'Create a quote for a transfer with locked exchange rate',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', description: 'Personal or business profile ID', required: true }),
    sourceCurrency: Property.ShortText({ displayName: 'Source Currency', description: 'ISO 4217 code (e.g., USD)', required: true }),
    targetCurrency: Property.ShortText({ displayName: 'Target Currency', description: 'ISO 4217 code (e.g., EUR)', required: true }),
    sourceAmount: Property.Number({ displayName: 'Source Amount', description: 'Amount to send (provide either source or target amount)', required: false }),
    targetAmount: Property.Number({ displayName: 'Target Amount', description: 'Amount to receive (provide either source or target amount)', required: false }),
  },
  async run(context) {
    const { profileId, sourceCurrency, targetCurrency, sourceAmount, targetAmount } = context.propsValue as unknown as {
      profileId: string; sourceCurrency: string; targetCurrency: string; sourceAmount?: number; targetAmount?: number
    }
    if (!sourceAmount && !targetAmount) {
      throw new Error('Either Source Amount or Target Amount must be provided')
    }
    return wiseRequest(context.auth as unknown as string, `/v2/quotes`, 'POST', {
      profileId: Number(profileId),
      sourceCurrency,
      targetCurrency,
      ...(sourceAmount && { sourceAmount }),
      ...(targetAmount && { targetAmount }),
    })
  },
})

const listTransfersAction = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List all transfers for a profile',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Incoming Payment Waiting', value: 'incoming_payment_waiting' },
          { label: 'Processing', value: 'processing' },
          { label: 'Funds Converted', value: 'funds_converted' },
          { label: 'Outgoing Payment Sent', value: 'outgoing_payment_sent' },
          { label: 'Cancelled', value: 'cancelled' },
          { label: 'Funds Refunded', value: 'funds_refunded' },
          { label: 'Bounced Back', value: 'bounced_back' },
        ],
      },
    }),
  },
  async run(context) {
    const { profileId, limit, offset, status } = context.propsValue as unknown as {
      profileId: string; limit?: number; offset?: number; status?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 10))
    params.set('offset', String(offset ?? 0))
    if (status) params.set('status', status)
    return wiseRequest(context.auth as unknown as string, `/v1/transfers?profile=${profileId}&${params}`)
  },
})

const getExchangeRateAction = createAction({
  name: 'get_exchange_rate',
  displayName: 'Get Exchange Rate',
  description: 'Get the current mid-market exchange rate between two currencies',
  requireAuth: true,
  props: {
    source: Property.ShortText({ displayName: 'Source Currency', description: 'ISO 4217 code (e.g., USD)', required: true }),
    target: Property.ShortText({ displayName: 'Target Currency', description: 'ISO 4217 code (e.g., EUR)', required: true }),
  },
  async run(context) {
    const { source, target } = context.propsValue as unknown as { source: string; target: string }
    return wiseRequest(context.auth as unknown as string, `/v1/rates?source=${source}&target=${target}`)
  },
})

export const wise = createPiece({
  displayName: 'Wise',
  description: 'International money transfer and multi-currency account platform',
  logoUrl: 'https://cdn.activepieces.com/pieces/wise.png',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Wise API token',
    required: true,
  }),
  actions: [listProfilesAction, createQuoteAction, listTransfersAction, getExchangeRateAction],
  triggers: [],
})
