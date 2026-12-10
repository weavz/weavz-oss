import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.zerobounce.net/v2'

async function zerobounceRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}api_key=${encodeURIComponent(apiKey)}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ZeroBounce API error (${response.status}): ${error}`)
  }
  return response.json()
}

const validateEmailAction = createAction({
  name: 'validate_email',
  displayName: 'Validate Email',
  description: 'Validate a single email address to check its deliverability and status',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The email address to validate', required: true }),
    ipAddress: Property.ShortText({ displayName: 'IP Address', description: 'The IP address the email sign-up was from (optional, for additional scoring)', required: false }),
  },
  async run(context) {
    const { email, ipAddress } = context.propsValue as unknown as { email: string; ipAddress?: string }
    const params = new URLSearchParams({ email })
    if (ipAddress) params.set('ip_address', ipAddress)
    return zerobounceRequest(context.auth as unknown as string, `/validate?${params}`)
  },
})

const getCreditsAction = createAction({
  name: 'get_credits',
  displayName: 'Get Credits',
  description: 'Retrieve the number of remaining validation credits in your ZeroBounce account',
  requireAuth: true,
  props: {},
  async run(context) {
    return zerobounceRequest(context.auth as unknown as string, '/getcredits')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ZeroBounce API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /validate)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return zerobounceRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const zerobounce = createPiece({
  displayName: 'ZeroBounce',
  description: 'Email validation and deliverability platform to reduce bounce rates',
  logoUrl: 'https://weavz.io/integrations/zerobounce.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your ZeroBounce API key. Find it in your ZeroBounce account under API.',
    required: true,
  }),
  actions: [validateEmailAction, getCreditsAction, customApiCallAction],
  triggers: [],
})
