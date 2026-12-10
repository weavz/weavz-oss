import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://app.loops.so/api/v1'

async function loopsRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Loops API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendEventAction = createAction({
  name: 'send_event',
  displayName: 'Send Event',
  description: 'Send an event to trigger automations in Loops',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Contact email address', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', description: 'Contact user ID', required: false }),
    eventName: Property.ShortText({ displayName: 'Event Name', required: true }),
    eventProperties: Property.Json({ displayName: 'Event Properties', description: 'Additional properties for the event', required: false }),
  },
  async run(context) {
    const { email, userId, eventName, eventProperties } = context.propsValue as unknown as {
      email?: string; userId?: string; eventName: string; eventProperties?: Record<string, unknown>
    }
    return loopsRequest(context.auth as unknown as string, '/events/send', 'POST', {
      ...(email && { email }),
      ...(userId && { userId }),
      eventName,
      ...(eventProperties && { eventProperties }),
    })
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in Loops',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
    mailingLists: Property.Json({ displayName: 'Mailing Lists', description: 'Object mapping list IDs to true/false', required: false }),
  },
  async run(context) {
    const { email, firstName, lastName, userId, source, mailingLists } = context.propsValue as unknown as {
      email: string; firstName?: string; lastName?: string; userId?: string; source?: string; mailingLists?: Record<string, unknown>
    }
    return loopsRequest(context.auth as unknown as string, '/contacts/create', 'POST', {
      email,
      ...(firstName && { firstName }),
      ...(lastName && { lastName }),
      ...(userId && { userId }),
      ...(source && { source }),
      ...(mailingLists && { mailingLists }),
    })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update an existing contact in Loops',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    properties: Property.Json({ displayName: 'Properties', description: 'Additional contact properties to update', required: false }),
  },
  async run(context) {
    const { email, firstName, lastName, properties } = context.propsValue as unknown as {
      email: string; firstName?: string; lastName?: string; properties?: Record<string, unknown>
    }
    return loopsRequest(context.auth as unknown as string, '/contacts/update', 'PUT', {
      email,
      ...(firstName && { firstName }),
      ...(lastName && { lastName }),
      ...(properties || {}),
    })
  },
})

const sendTransactionalAction = createAction({
  name: 'send_transactional',
  displayName: 'Send Transactional Email',
  description: 'Send a transactional email through Loops',
  requireAuth: true,
  props: {
    transactionalId: Property.ShortText({ displayName: 'Transactional Email ID', required: true }),
    email: Property.ShortText({ displayName: 'Recipient Email', required: true }),
    dataVariables: Property.Json({ displayName: 'Data Variables', description: 'Variables to populate in the email template', required: false }),
    addToAudience: Property.Checkbox({ displayName: 'Add to Audience', description: 'Whether to add the recipient as a contact', required: false }),
  },
  async run(context) {
    const { transactionalId, email, dataVariables, addToAudience } = context.propsValue as unknown as {
      transactionalId: string; email: string; dataVariables?: Record<string, unknown>; addToAudience?: boolean
    }
    return loopsRequest(context.auth as unknown as string, '/transactional', 'POST', {
      transactionalId,
      email,
      ...(dataVariables && { dataVariables }),
      ...(addToAudience !== undefined && { addToAudience }),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Loops API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return loopsRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const loops = createPiece({
  displayName: 'Loops',
  description: 'Email platform for modern SaaS companies with transactional and marketing emails',
  logoUrl: 'https://weavz.io/integrations/loops.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Loops API key',
    required: true,
  }),
  actions: [sendEventAction, createContactAction, updateContactAction, sendTransactionalAction, customApiCallAction],
  triggers: [],
})
