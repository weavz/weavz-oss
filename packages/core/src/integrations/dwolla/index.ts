import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

function getBaseUrl(environment: string): string {
  return environment === 'sandbox' ? 'https://api-sandbox.dwolla.com' : 'https://api.dwolla.com'
}

function getTokenUrl(environment: string): string {
  return environment === 'sandbox' ? 'https://api-sandbox.dwolla.com/token' : 'https://api.dwolla.com/token'
}

async function getAccessToken(auth: { key: string; secret: string; environment: string }): Promise<string> {
  const tokenUrl = getTokenUrl(auth.environment)
  const credentials = btoa(`${auth.key}:${auth.secret}`)
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Dwolla token error (${response.status}): ${error}`)
  }
  const data = await response.json() as { access_token: string }
  return data.access_token
}

async function dwollaRequest(auth: { key: string; secret: string; environment: string }, path: string, method: string, body?: Record<string, unknown>) {
  const accessToken = await getAccessToken(auth)
  const baseUrl = getBaseUrl(auth.environment)
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Accept': 'application/vnd.dwolla.v1.hal+json',
      'Content-Type': 'application/vnd.dwolla.v1.hal+json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Dwolla API error (${response.status}): ${error}`)
  }
  if (response.status === 201) {
    return { location: response.headers.get('Location') }
  }
  return response.json()
}

const listCustomersAction = createAction({
  name: 'list_customers',
  displayName: 'List Customers',
  description: 'List customers in your Dwolla account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search by first name, last name, or email', required: false }),
  },
  async run(context) {
    const { limit, offset, search } = context.propsValue as unknown as { limit?: number; offset?: number; search?: string }
    const auth = context.auth as unknown as { key: string; secret: string; environment: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    if (search) params.set('search', search)
    return dwollaRequest(auth, `/customers?${params}`, 'GET')
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a new customer in Dwolla (unverified receive-only)',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    businessName: Property.ShortText({ displayName: 'Business Name', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, businessName } = context.propsValue as unknown as {
      firstName: string; lastName: string; email: string; businessName?: string
    }
    const auth = context.auth as unknown as { key: string; secret: string; environment: string }
    return dwollaRequest(auth, '/customers', 'POST', {
      firstName,
      lastName,
      email,
      ...(businessName && { businessName }),
    })
  },
})

const createTransferAction = createAction({
  name: 'create_transfer',
  displayName: 'Create Transfer',
  description: 'Initiate a money transfer between two funding sources',
  requireAuth: true,
  props: {
    sourceUrl: Property.ShortText({ displayName: 'Source Funding URL', description: 'Full Dwolla URL of the source funding source', required: true }),
    destinationUrl: Property.ShortText({ displayName: 'Destination Funding URL', description: 'Full Dwolla URL of the destination funding source', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', description: 'Transfer amount (e.g., 10.00)', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', required: false, defaultValue: 'USD' }),
  },
  async run(context) {
    const { sourceUrl, destinationUrl, amount, currency } = context.propsValue as unknown as {
      sourceUrl: string; destinationUrl: string; amount: string; currency?: string
    }
    const auth = context.auth as unknown as { key: string; secret: string; environment: string }
    return dwollaRequest(auth, '/transfers', 'POST', {
      _links: {
        source: { href: sourceUrl },
        destination: { href: destinationUrl },
      },
      amount: {
        currency: currency || 'USD',
        value: amount,
      },
    })
  },
})

const listTransfersAction = createAction({
  name: 'list_transfers',
  displayName: 'List Transfers',
  description: 'List transfers for a specific customer',
  requireAuth: true,
  props: {
    customerUrl: Property.ShortText({ displayName: 'Customer URL', description: 'Full Dwolla URL of the customer', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { customerUrl, limit, offset } = context.propsValue as unknown as { customerUrl: string; limit?: number; offset?: number }
    const auth = context.auth as unknown as { key: string; secret: string; environment: string }
    const customerId = customerUrl.split('/').pop()
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    return dwollaRequest(auth, `/customers/${customerId}/transfers?${params}`, 'GET')
  },
})

export const dwolla = createPiece({
  displayName: 'Dwolla',
  description: 'Payment platform for facilitating ACH bank transfers',
  logoUrl: 'https://cdn.activepieces.com/pieces/dwolla.png',
  authors: [],
  categories: [PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Dwolla API credentials (OAuth client credentials)',
    required: true,
    props: {
      key: PieceAuth.SecretText({ displayName: 'App Key', description: 'Your Dwolla application key (client ID)', required: true }),
      secret: PieceAuth.SecretText({ displayName: 'App Secret', description: 'Your Dwolla application secret', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        options: {
          options: [
            { label: 'Sandbox', value: 'sandbox' },
            { label: 'Production', value: 'production' },
          ],
        },
      }),
    },
  }),
  actions: [listCustomersAction, createCustomerAction, createTransferAction, listTransfersAction],
  triggers: [],
})
