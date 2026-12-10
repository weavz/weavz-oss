import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type WildApricotAuth = {
  apiKey?: string
  accountId?: string
}

type RequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
}

const API_BASE_URL = 'https://api.wildapricot.org/v2.1'
const TOKEN_URL = 'https://oauth.wildapricot.org/auth/token'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function authProps(auth: unknown): { apiKey: string; accountId: string } {
  const props = customAuthProps<WildApricotAuth>(auth, 'Wild Apricot authentication')
  const apiKey = props.apiKey?.trim()
  const accountId = props.accountId?.trim()
  if (!apiKey) throw new Error('Wild Apricot API key is required.')
  if (!accountId) throw new Error('Wild Apricot account ID is required.')
  if (!/^\d+$/.test(accountId)) throw new Error('Wild Apricot account ID must contain digits only.')
  return { apiKey, accountId }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function accessToken(apiKey: string): Promise<string> {
  const body = new URLSearchParams()
  body.set('grant_type', 'client_credentials')
  body.set('scope', 'auto')
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`APIKEY:${apiKey}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Wild Apricot token error (${response.status}): ${JSON.stringify(data)}`)
  if (!data || typeof data !== 'object' || typeof (data as JsonObject).access_token !== 'string') {
    throw new Error('Wild Apricot token response did not include access_token.')
  }
  return (data as { access_token: string }).access_token
}

async function wildApricotRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  const { apiKey, accountId } = authProps(auth)
  const token = await accessToken(apiKey)
  const url = new URL(`${API_BASE_URL}/accounts/${accountId}${path}`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Wild Apricot API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const pagingProps = {
  top: Property.Number({ displayName: 'Top', required: false, defaultValue: 100 }),
  skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
}

function listAction(name: string, displayName: string, path: string, description: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...pagingProps, ...extraProps },
    async run(context) {
      const props = context.propsValue as JsonObject
      return wildApricotRequest(context.auth, path, { query: props })
    },
  })
}

function getAction(name: string, displayName: string, path: (id: string) => string, idLabel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idLabel, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string }
      return wildApricotRequest(context.auth, path(props.id))
    },
  })
}

function writeAction(name: string, displayName: string, method: string, path: (props: JsonObject) => string, description: string, propsDef: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...propsDef,
      data: Property.Json({ displayName: 'Data', description: 'Wild Apricot JSON request body using official API field names.', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return wildApricotRequest(context.auth, path(props), { method, body: props.data as JsonObject })
    },
  })
}

const listContactsAction = listAction('list_contacts', 'List Contacts', '/contacts', 'List contacts or members with pagination and optional Wild Apricot query parameters.', {
  email: Property.ShortText({ displayName: 'Email', required: false }),
  filter: Property.ShortText({ displayName: 'Filter', description: 'Optional OData-style filter supported by Wild Apricot.', required: false }),
})
const getContactAction = getAction('get_contact', 'Get Contact', (id) => `/contacts/${encodeURIComponent(id)}`, 'Contact ID', 'Get one Wild Apricot contact or member.')
const createContactAction = writeAction('create_contact', 'Create Contact', 'POST', () => '/contacts', 'Create a Wild Apricot contact or member.')
const updateContactAction = writeAction('update_contact', 'Update Contact', 'PUT', (props) => `/contacts/${encodeURIComponent(String(props.contactId))}`, 'Update a Wild Apricot contact or member.', {
  contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
})
const deleteContactAction = writeAction('delete_contact', 'Delete Contact', 'DELETE', (props) => `/contacts/${encodeURIComponent(String(props.contactId))}`, 'Delete a Wild Apricot contact.', {
  contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
})

const listEventsAction = listAction('list_events', 'List Events', '/events', 'List Wild Apricot events visible to the connected account.')
const getEventAction = getAction('get_event', 'Get Event', (id) => `/events/${encodeURIComponent(id)}`, 'Event ID', 'Get one Wild Apricot event.')
const createEventAction = writeAction('create_event', 'Create Event', 'POST', () => '/events', 'Create a Wild Apricot event.')
const updateEventAction = writeAction('update_event', 'Update Event', 'PUT', (props) => `/events/${encodeURIComponent(String(props.eventId))}`, 'Update a Wild Apricot event.', {
  eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
})
const deleteEventAction = writeAction('delete_event', 'Delete Event', 'DELETE', (props) => `/events/${encodeURIComponent(String(props.eventId))}`, 'Delete a Wild Apricot event.', {
  eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
})

const listEventRegistrationsAction = listAction('list_event_registrations', 'List Event Registrations', '/eventregistrations', 'List event registrations for the connected Wild Apricot account.', {
  eventId: Property.ShortText({ displayName: 'Event ID', required: false }),
  contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
})
const getEventRegistrationAction = getAction('get_event_registration', 'Get Event Registration', (id) => `/eventregistrations/${encodeURIComponent(id)}`, 'Registration ID', 'Get one event registration.')
const createEventRegistrationAction = writeAction('create_event_registration', 'Create Event Registration', 'POST', () => '/eventregistrations', 'Register a contact for an event.')
const updateEventRegistrationAction = writeAction('update_event_registration', 'Update Event Registration', 'PUT', (props) => `/eventregistrations/${encodeURIComponent(String(props.registrationId))}`, 'Update an event registration.', {
  registrationId: Property.ShortText({ displayName: 'Registration ID', required: true }),
})
const deleteEventRegistrationAction = writeAction('delete_event_registration', 'Delete Event Registration', 'DELETE', (props) => `/eventregistrations/${encodeURIComponent(String(props.registrationId))}`, 'Delete an event registration.', {
  registrationId: Property.ShortText({ displayName: 'Registration ID', required: true }),
})

const listInvoicesAction = listAction('list_invoices', 'List Invoices', '/invoices', 'List invoices with optional contact, event, or date filters.')
const getInvoiceAction = getAction('get_invoice', 'Get Invoice', (id) => `/invoices/${encodeURIComponent(id)}`, 'Invoice ID', 'Get one invoice.')
const listPaymentsAction = listAction('list_payments', 'List Payments', '/payments', 'List payments with optional contact, event, or date filters.')
const getPaymentAction = getAction('get_payment', 'Get Payment', (id) => `/payments/${encodeURIComponent(id)}`, 'Payment ID', 'Get one payment.')
const listContactFieldsAction = listAction('list_contact_fields', 'List Contact Fields', '/contactfields', 'List contact and membership fields available in Wild Apricot.')

export const wildApricot = createPiece({
  displayName: 'Wild Apricot',
  description: 'Membership, contacts, events, invoices, and payments for Wild Apricot associations and nonprofits.',
  logoUrl: 'https://weavz.io/integrations/wild-apricot.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Wild Apricot API Key',
    description: 'Use a Wild Apricot API key and numeric account ID. The integration exchanges the API key for an OAuth token at runtime.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      accountId: Property.ShortText({ displayName: 'Account ID', description: 'Numeric Wild Apricot account ID.', required: true }),
    },
  }),
  actions: [
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listContactFieldsAction,
    listEventsAction,
    getEventAction,
    createEventAction,
    updateEventAction,
    deleteEventAction,
    listEventRegistrationsAction,
    getEventRegistrationAction,
    createEventRegistrationAction,
    updateEventRegistrationAction,
    deleteEventRegistrationAction,
    listInvoicesAction,
    getInvoiceAction,
    listPaymentsAction,
    getPaymentAction,
  ],
  triggers: [],
})
