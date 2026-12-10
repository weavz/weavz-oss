import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

async function getAccessToken(clientId: string, clientSecret: string): Promise<string> {
  const response = await fetch('https://api.snov.io/v1/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
  })
  const data = await response.json() as { access_token: string }
  if (!response.ok) throw new Error(`Snov.io auth error (${response.status}): ${JSON.stringify(data)}`)
  return data.access_token
}

async function snovRequest(accessToken: string, path: string, body: Record<string, unknown>) {
  const response = await fetch(`https://api.snov.io/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, access_token: accessToken }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Snov.io API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const findEmailAction = createAction({
  name: 'find_email',
  displayName: 'Find Email',
  description: 'Find email addresses associated with a domain',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'The domain to search (e.g. stripe.com)', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type', description: 'Filter by email type', required: false,
      options: { options: [{ label: 'All', value: 'all' }, { label: 'Personal', value: 'personal' }, { label: 'Generic', value: 'generic' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const accessToken = await getAccessToken(auth.clientId, auth.clientSecret)
    const { domain, type, limit } = context.propsValue as unknown as { domain: string; type?: string; limit?: number }
    const body: Record<string, unknown> = { domain }
    if (type) body.type = type
    if (limit) body.limit = limit
    return snovRequest(accessToken, '/get-emails-from-url', body)
  },
})

const verifyEmailAction = createAction({
  name: 'verify_email',
  displayName: 'Verify Email',
  description: 'Verify the deliverability of an email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The email address to verify', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const accessToken = await getAccessToken(auth.clientId, auth.clientSecret)
    const { email } = context.propsValue as unknown as { email: string }
    return snovRequest(accessToken, '/email-verification', { email })
  },
})

const addToListAction = createAction({
  name: 'add_to_list',
  displayName: 'Add Prospect to List',
  description: 'Add a prospect to a specific list',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The prospect email address', required: true }),
    listId: Property.Number({ displayName: 'List ID', description: 'The ID of the list to add the prospect to', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', description: "The prospect's first name", required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', description: "The prospect's last name", required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const accessToken = await getAccessToken(auth.clientId, auth.clientSecret)
    const { email, listId, firstName, lastName } = context.propsValue as unknown as {
      email: string; listId: number; firstName?: string; lastName?: string
    }
    const body: Record<string, unknown> = { email, listId }
    if (firstName) body.firstName = firstName
    if (lastName) body.lastName = lastName
    return snovRequest(accessToken, '/add-prospect-to-list', body)
  },
})

const getProspectAction = createAction({
  name: 'get_prospect',
  displayName: 'Get Prospect',
  description: 'Get prospect details by email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The prospect email address', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const accessToken = await getAccessToken(auth.clientId, auth.clientSecret)
    const { email } = context.propsValue as unknown as { email: string }
    return snovRequest(accessToken, '/get-prospect-by-email', { email })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Snov.io API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /get-emails-from-url)', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Request body (access_token will be added automatically)', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const accessToken = await getAccessToken(auth.clientId, auth.clientSecret)
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const requestBody = { ...(body ?? {}), access_token: accessToken }
    const response = await fetch(`https://api.snov.io/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method !== 'GET' ? { body: JSON.stringify(requestBody) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`Snov.io API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

// --- Triggers ---

const emailVerifiedTrigger = createTrigger({
  name: 'email_verified',
  displayName: 'Email Verified',
  description: 'Triggers when an email verification result is available',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { email: 'john@example.com', result: 'valid' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const accessToken = await getAccessToken(auth.clientId, auth.clientSecret)
    const response = await fetch('https://api.snov.io/v1/get-emails-verification-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: accessToken }),
    })
    const data = await response.json() as { data?: Array<{ date?: string; [key: string]: unknown }> }
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(data) ? data : (data.data || [])
    return items.filter((r: { date?: string }) => r.date && new Date(r.date) > new Date(lastPoll))
  },
})

export const snovIo = createPiece({
  displayName: 'Snov.io',
  description: 'Email finder, verifier, and outreach automation',
  logoUrl: 'https://weavz.io/integrations/snov-io.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Snov.io API credentials (Client ID and Client Secret)',
    required: true,
    props: {
      clientId: Property.ShortText({
        displayName: 'Client ID',
        description: 'Your Snov.io Client ID',
        required: true,
      }),
      clientSecret: Property.ShortText({
        displayName: 'Client Secret',
        description: 'Your Snov.io Client Secret',
        required: true,
      }),
    },
  }),
  actions: [findEmailAction, verifyEmailAction, addToListAction, getProspectAction, customApiCallAction],
  triggers: [emailVerifiedTrigger],
})
