import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const TRACK_URL = 'https://track.customer.io/api/v1'
const APP_URL = 'https://api.customer.io/v1'
const TRACK_EU_URL = 'https://track-eu.customer.io/api/v1'
const APP_EU_URL = 'https://api-eu.customer.io/v1'

type CustomerIoAuth = {
  siteId: string
  apiKey: string
  appApiKey?: string
  region?: 'us' | 'eu'
}

function getCustomerIoAuth(auth: unknown): CustomerIoAuth {
  const props = customAuthProps<CustomerIoAuth>(auth, 'Customer.io authentication')
  if (!props.siteId || !props.apiKey) {
    throw new Error('Customer.io Site ID and Track API Key are required.')
  }
  return props
}

function requireAppApiKey(auth: CustomerIoAuth): string {
  if (!auth.appApiKey) {
    throw new Error('Customer.io App API Key must be configured on the connection for App API actions.')
  }
  return auth.appApiKey
}

async function trackRequest(auth: CustomerIoAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const credentials = btoa(`${auth.siteId}:${auth.apiKey}`)
  const response = await fetch(`${auth.region === 'eu' ? TRACK_EU_URL : TRACK_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Customer.io Track API error (${response.status}): ${error}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text) : { success: true }
}

async function appRequest(auth: CustomerIoAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${auth.region === 'eu' ? APP_EU_URL : APP_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${requireAppApiKey(auth)}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Customer.io App API error (${response.status}): ${error}`)
  }
  return response.json()
}

function appendQuery(path: string, query: Record<string, unknown>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object`)
}

const identifyPersonAction = createAction({
  name: 'identify_person',
  displayName: 'Identify Person',
  description: 'Create or update a customer profile in Customer.io',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Customer ID', description: 'Unique identifier for the customer', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    attributes: Property.Json({ displayName: 'Attributes', description: 'Additional customer attributes as JSON', required: false }),
  },
  async run(context) {
    const { identifier, email, attributes } = context.propsValue as unknown as {
      identifier: string; email?: string; attributes?: Record<string, unknown>
    }
    const auth = getCustomerIoAuth(context.auth)
    return trackRequest(auth, `/customers/${encodeURIComponent(identifier)}`, 'PUT', {
      ...(email && { email }),
      ...(parseJsonObject(attributes, 'Attributes') || {}),
    })
  },
})

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Track an event for a customer in Customer.io',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Customer ID', required: true }),
    eventName: Property.ShortText({ displayName: 'Event Name', required: true }),
    data: Property.Json({ displayName: 'Event Data', description: 'Additional event data as JSON', required: false }),
  },
  async run(context) {
    const { identifier, eventName, data } = context.propsValue as unknown as {
      identifier: string; eventName: string; data?: Record<string, unknown>
    }
    const auth = getCustomerIoAuth(context.auth)
    return trackRequest(auth, `/customers/${encodeURIComponent(identifier)}/events`, 'POST', {
      name: eventName,
      ...(data && { data: parseJsonObject(data, 'Event Data') }),
    })
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List all segments in your Customer.io workspace',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getCustomerIoAuth(context.auth)
    return appRequest(auth, '/segments')
  },
})

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List people in Customer.io using the App API. Requires App API key.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    start: Property.ShortText({ displayName: 'Start Cursor', required: false }),
  },
  async run(context) {
    const auth = getCustomerIoAuth(context.auth)
    const props = context.propsValue as unknown as { email?: string; limit?: number; start?: string }
    return appRequest(auth, appendQuery('/customers', {
      email: props.email,
      limit: Math.min(Math.max(Number(props.limit ?? 50), 1), 100),
      start: props.start,
    }))
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get one Customer.io person by customer ID. Requires App API key.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { identifier } = context.propsValue as unknown as { identifier: string }
    return appRequest(getCustomerIoAuth(context.auth), `/customers/${encodeURIComponent(identifier)}`)
  },
})

const deletePersonAction = createAction({
  name: 'delete_person',
  displayName: 'Delete Person',
  description: 'Delete a person from Customer.io by precise customer ID using the Track API. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Customer ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { identifier, confirmDelete } = context.propsValue as unknown as { identifier: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked to delete a person.')
    return trackRequest(getCustomerIoAuth(context.auth), `/customers/${encodeURIComponent(identifier)}`, 'DELETE')
  },
})

const sendTransactionalEmailAction = createAction({
  name: 'send_transactional_email',
  displayName: 'Send Transactional Email',
  description: 'Send a Customer.io transactional email to one recipient using a transactional message template. Requires App API key.',
  requireAuth: true,
  props: {
    transactionalMessageId: Property.ShortText({ displayName: 'Transactional Message ID', required: true }),
    to: Property.ShortText({ displayName: 'To Email', required: true }),
    identifiers: Property.Json({ displayName: 'Identifiers', description: 'Optional identifiers object such as { "id": "customer_123" }.', required: false }),
    messageData: Property.Json({ displayName: 'Message Data', description: 'Template variables for this message.', required: false }),
    subject: Property.ShortText({ displayName: 'Subject Override', required: false }),
    from: Property.ShortText({ displayName: 'From Override', required: false }),
    replyTo: Property.ShortText({ displayName: 'Reply-To Override', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      transactionalMessageId: string; to: string; identifiers?: Record<string, unknown>; messageData?: Record<string, unknown>
      subject?: string; from?: string; replyTo?: string
    }
    return appRequest(getCustomerIoAuth(context.auth), '/send/email', 'POST', {
      transactional_message_id: props.transactionalMessageId,
      to: props.to,
      identifiers: parseJsonObject(props.identifiers, 'Identifiers'),
      message_data: parseJsonObject(props.messageData, 'Message Data') ?? {},
      subject: props.subject,
      from: props.from,
      reply_to: props.replyTo,
    })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List campaigns in your Customer.io workspace',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getCustomerIoAuth(context.auth)
    const { limit } = context.propsValue as unknown as { limit?: number }
    const params = new URLSearchParams({ limit: String(Math.min(Math.max(Number(limit ?? 50), 1), 100)) })
    return appRequest(auth, `/campaigns?${params}`)
  },
})

export const customerIo = createPiece({
  displayName: 'Customer.io',
  description: 'Messaging platform for marketing automation, people, events, segments, campaigns, and transactional messages.',
  logoUrl: 'https://weavz.io/integrations/customer-io.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Customer.io credentials. Site ID and Track API Key are used for Track API Basic auth. Add an App API Key for people, campaign, segment, and transactional email actions.',
    required: true,
    props: {
      siteId: Property.ShortText({ displayName: 'Site ID', description: 'Your Customer.io Site ID', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'Track API Key', description: 'Customer.io Track API key used with Site ID for Basic auth.', required: true }),
      appApiKey: PieceAuth.SecretText({ displayName: 'App API Key', description: 'Optional Customer.io App API key required for App API actions.', required: false }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'us',
        options: {
          options: [
            { label: 'US', value: 'us' },
            { label: 'EU', value: 'eu' },
          ],
        },
      }),
    },
  }),
  actions: [
    identifyPersonAction,
    trackEventAction,
    listPeopleAction,
    getPersonAction,
    deletePersonAction,
    listSegmentsAction,
    listCampaignsAction,
    sendTransactionalEmailAction,
  ],
  triggers: [],
})
