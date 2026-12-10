import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const GRAPHQL_URL = 'https://api.getjobber.com/api/graphql'
const WEBHOOK_URL = 'https://api.getjobber.com/api/webhooks'

async function jobberGql(token: string, query: string, variables?: Record<string, unknown>): Promise<any> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-JOBBER-GRAPHQL-VERSION': '2024-09-16',
    },
    body: JSON.stringify({ query, variables }),
  })
  const data: any = await response.json()
  if (data.errors) throw new Error(`Jobber API error: ${JSON.stringify(data.errors)}`)
  return data.data
}

async function jobberRest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`https://api.getjobber.com/api${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Jobber API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get a client by ID from Jobber',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as unknown as { clientId: string }
    const token = (context.auth as any).access_token
    return jobberGql(token, `query($id: EncodedId!) { client(id: $id) { id name firstName lastName email phone } }`, { id: clientId })
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a new client in Jobber',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; phone?: string
    }
    const token = (context.auth as any).access_token
    const input: Record<string, unknown> = { firstName, lastName }
    if (email) input.email = email
    if (phone) input.phone = phone
    return jobberGql(
      token,
      `mutation($input: ClientCreateInput!) { clientCreate(input: $input) { client { id name } userErrors { message path } } }`,
      { input },
    )
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get a job by ID from Jobber',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { jobId } = context.propsValue as unknown as { jobId: string }
    const token = (context.auth as any).access_token
    return jobberGql(token, `query($id: EncodedId!) { job(id: $id) { id title status startAt endAt client { id name } } }`, { id: jobId })
  },
})

const createJobAction = createAction({
  name: 'create_job',
  displayName: 'Create Job',
  description: 'Create a new job in Jobber',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    startAt: Property.ShortText({ displayName: 'Start At', description: 'ISO 8601 date-time', required: false }),
    instructions: Property.LongText({ displayName: 'Instructions', required: false }),
  },
  async run(context) {
    const { clientId, title, startAt, instructions } = context.propsValue as unknown as {
      clientId: string; title: string; startAt?: string; instructions?: string
    }
    const token = (context.auth as any).access_token
    const input: Record<string, unknown> = { clientId, title }
    if (startAt) input.startAt = startAt
    if (instructions) input.instructions = instructions
    return jobberGql(
      token,
      `mutation($input: JobCreateInput!) { jobCreate(input: $input) { job { id title } userErrors { message path } } }`,
      { input },
    )
  },
})

const createQuoteAction = createAction({
  name: 'create_quote',
  displayName: 'Create Quote',
  description: 'Create a new quote in Jobber',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    lineItems: Property.Json({ displayName: 'Line Items', description: 'JSON array of line items', required: true }),
  },
  async run(context) {
    const { clientId, title, lineItems } = context.propsValue as unknown as {
      clientId: string; title: string; lineItems: unknown
    }
    const token = (context.auth as any).access_token
    const parsed = typeof lineItems === 'string' ? JSON.parse(lineItems) : lineItems
    return jobberGql(
      token,
      `mutation($input: QuoteCreateInput!) { quoteCreate(input: $input) { quote { id title } userErrors { message path } } }`,
      { input: { clientId, title, lineItems: parsed } },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Execute a custom GraphQL query against the Jobber API',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GraphQL Query', description: 'The GraphQL query or mutation to execute', required: true }),
    variables: Property.Json({ displayName: 'Variables', description: 'GraphQL variables as JSON', required: false }),
  },
  async run(context) {
    const { query, variables } = context.propsValue as unknown as { query: string; variables?: Record<string, unknown> }
    const token = (context.auth as any).access_token
    const parsed = variables ? (typeof variables === 'string' ? JSON.parse(variables) : variables) : undefined
    return jobberGql(token, query, parsed)
  },
})

// --- Triggers ---

const jobCreatedTrigger = createTrigger({
  name: 'job_created',
  displayName: 'Job Created',
  description: 'Triggers when a new job is created in Jobber',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { webHookEvent: { itemId: '123' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await jobberRest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      topic: 'JOB_CREATE',
    })
    await context.store.put('webhookId', result.id || result.webhook?.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = (context.auth as any).access_token
      await jobberRest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const quoteApprovedTrigger = createTrigger({
  name: 'quote_approved',
  displayName: 'Quote Approved',
  description: 'Triggers when a quote is approved in Jobber',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { webHookEvent: { itemId: '123' } },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await jobberRest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      topic: 'QUOTE_APPROVE',
    })
    await context.store.put('webhookId', result.id || result.webhook?.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = (context.auth as any).access_token
      await jobberRest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const jobber = createPiece({
  displayName: 'Jobber',
  description: 'Field service management platform for quoting, scheduling, invoicing, and client management',
  logoUrl: 'https://weavz.io/integrations/jobber.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Jobber OAuth2',
    required: true,
    authUrl: 'https://api.getjobber.com/api/oauth/authorize',
    tokenUrl: 'https://api.getjobber.com/api/oauth/token',
    scope: ['read_clients', 'write_clients', 'read_jobs', 'write_jobs', 'read_quotes', 'write_quotes'],
  }),
  actions: [
    getClientAction, createClientAction, getJobAction,
    createJobAction, createQuoteAction, customApiCallAction,
  ],
  triggers: [jobCreatedTrigger, quoteApprovedTrigger],
})
