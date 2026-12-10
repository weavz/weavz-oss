import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function plaidRequest(auth: { clientId: string; secret: string; environment: string }, path: string, body: Record<string, unknown>) {
  const baseUrl = `https://${auth.environment}.plaid.com`
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: auth.clientId,
      secret: auth.secret,
      ...body,
    }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Plaid API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createLinkTokenAction = createAction({
  name: 'create_link_token',
  displayName: 'Create Link Token',
  description: 'Create a link token for Plaid Link initialization',
  requireAuth: true,
  props: {
    clientName: Property.ShortText({ displayName: 'Client Name', description: 'Your app name shown to users', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', description: 'Unique identifier for the user', required: true }),
    products: Property.Array({ displayName: 'Products', description: 'Plaid products to use (e.g., transactions, auth)', required: true }),
    countryCodes: Property.Array({ displayName: 'Country Codes', description: 'Country codes (e.g., US, GB)', required: true }),
    language: Property.ShortText({ displayName: 'Language', required: false, defaultValue: 'en' }),
  },
  async run(context) {
    const { clientName, userId, products, countryCodes, language } = context.propsValue as unknown as {
      clientName: string; userId: string; products: string[]; countryCodes: string[]; language?: string
    }
    const auth = context.auth as unknown as { clientId: string; secret: string; environment: string }
    return plaidRequest(auth, '/link/token/create', {
      client_name: clientName,
      user: { client_user_id: userId },
      products,
      country_codes: countryCodes,
      language: language ?? 'en',
    })
  },
})

const getAccountsAction = createAction({
  name: 'get_accounts',
  displayName: 'Get Accounts',
  description: 'Retrieve accounts associated with an access token',
  requireAuth: true,
  props: {
    accessToken: Property.ShortText({ displayName: 'Access Token', description: 'Plaid access token from item exchange', required: true }),
  },
  async run(context) {
    const { accessToken } = context.propsValue as unknown as { accessToken: string }
    const auth = context.auth as unknown as { clientId: string; secret: string; environment: string }
    return plaidRequest(auth, '/accounts/get', { access_token: accessToken })
  },
})

const getTransactionsAction = createAction({
  name: 'get_transactions',
  displayName: 'Get Transactions',
  description: 'Retrieve transactions for an account',
  requireAuth: true,
  props: {
    accessToken: Property.ShortText({ displayName: 'Access Token', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { accessToken, startDate, endDate, count, offset } = context.propsValue as unknown as {
      accessToken: string; startDate: string; endDate: string; count?: number; offset?: number
    }
    const auth = context.auth as unknown as { clientId: string; secret: string; environment: string }
    return plaidRequest(auth, '/transactions/get', {
      access_token: accessToken,
      start_date: startDate,
      end_date: endDate,
      options: { count: count ?? 100, offset: offset ?? 0 },
    })
  },
})

const getBalanceAction = createAction({
  name: 'get_balance',
  displayName: 'Get Balance',
  description: 'Retrieve real-time balance for accounts',
  requireAuth: true,
  props: {
    accessToken: Property.ShortText({ displayName: 'Access Token', required: true }),
  },
  async run(context) {
    const { accessToken } = context.propsValue as unknown as { accessToken: string }
    const auth = context.auth as unknown as { clientId: string; secret: string; environment: string }
    return plaidRequest(auth, '/accounts/balance/get', { access_token: accessToken })
  },
})

export const plaid = createPiece({
  displayName: 'Plaid',
  description: 'Financial data infrastructure for connecting bank accounts',
  logoUrl: 'https://cdn.activepieces.com/pieces/plaid.png',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Plaid API credentials',
    required: true,
    props: {
      clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
      secret: PieceAuth.SecretText({ displayName: 'Secret', description: 'Your Plaid API secret', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'sandbox',
        options: {
          options: [
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Development', value: 'development' },
            { label: 'Production', value: 'production' },
          ],
        },
      }),
    },
  }),
  actions: [createLinkTokenAction, getAccountsAction, getTransactionsAction, getBalanceAction],
  triggers: [],
})
