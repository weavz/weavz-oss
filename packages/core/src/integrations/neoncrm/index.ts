import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type RequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
}

const BASE_URL = 'https://api.neoncrm.com/v2'
const API_VERSION = '2.0'

const webhookEventOptions = [
  'CREATE_ACCOUNT',
  'UPDATE_ACCOUNT',
  'DELETE_ACCOUNT',
  'CREATE_DONATION',
  'UPDATE_DONATION',
  'DELETE_DONATION',
  'CREATE_CAMPAIGN',
  'UPDATE_CAMPAIGN',
  'DELETE_CAMPAIGN',
  'CREATE_EVENT',
  'UPDATE_EVENT',
  'DELETE_EVENT',
  'CREATE_EVENT_REGISTRATION',
  'UPDATE_EVENT_REGISTRATION',
  'DELETE_EVENT_REGISTRATION',
]

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) cleaned[key] = value
  }
  return cleaned
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function basicAuth(auth: unknown): string {
  if (!isRecord(auth) || typeof auth.username !== 'string' || typeof auth.password !== 'string') {
    throw new Error('Neon CRM organization ID and API key are required.')
  }
  return `Basic ${btoa(`${auth.username}:${auth.password}`)}`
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

async function neonRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: basicAuth(auth),
      'NEON-API-VERSION': API_VERSION,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Neon CRM API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function jsonDataProp(displayName = 'Data', description = 'Neon CRM JSON request body.') {
  return Property.Json({ displayName, description, required: true })
}

function searchAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      searchRequest: jsonDataProp('Search Request', 'Neon CRM SearchRequest JSON body with searchFields, outputFields, and pagination.'),
    },
    async run(context) {
      const props = context.propsValue as { searchRequest: JsonObject }
      return neonRequest(context.auth, path, { method: 'POST', body: props.searchRequest })
    },
  })
}

function getAction(name: string, displayName: string, pathPrefix: string, idName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idName, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string }
      return neonRequest(context.auth, `${pathPrefix}/${encodeURIComponent(props.id)}`)
    },
  })
}

function updateAction(name: string, displayName: string, pathPrefix: string, idName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idName, required: true }),
      data: jsonDataProp(),
      replaceAllFields: Property.Checkbox({ displayName: 'Replace All Fields', description: 'Use PUT instead of PATCH. PUT requires a complete object.', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; data: JsonObject; replaceAllFields?: boolean }
      return neonRequest(context.auth, `${pathPrefix}/${encodeURIComponent(props.id)}`, {
        method: props.replaceAllFields ? 'PUT' : 'PATCH',
        body: props.data,
      })
    },
  })
}

function deleteAction(name: string, displayName: string, pathPrefix: string, idName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idName, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string }
      return neonRequest(context.auth, `${pathPrefix}/${encodeURIComponent(props.id)}`, { method: 'DELETE' })
    },
  })
}

function postAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...propsDef,
      data: jsonDataProp(),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { data: JsonObject }
      return neonRequest(context.auth, path(props), { method: 'POST', body: props.data })
    },
  })
}

function nestedUpdateAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...propsDef,
      data: jsonDataProp(),
      replaceAllFields: Property.Checkbox({ displayName: 'Replace All Fields', description: 'Use PUT instead of PATCH. PUT requires a complete object.', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { data: JsonObject; replaceAllFields?: boolean }
      return neonRequest(context.auth, path(props), { method: props.replaceAllFields ? 'PUT' : 'PATCH', body: props.data })
    },
  })
}

function nestedDeleteAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: propsDef,
    async run(context) {
      return neonRequest(context.auth, path(context.propsValue as JsonObject), { method: 'DELETE' })
    },
  })
}

const searchAccountsAction = searchAction('search_accounts', 'Search Accounts', '/accounts/search', 'Search donor/contact accounts using Neon CRM report-style search criteria.')
const getAccountAction = getAction('get_account', 'Get Account', '/accounts', 'Account ID', 'Get a Neon CRM account by ID.')

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create an individual or company account in Neon CRM.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Account Data', 'Neon CRM Account JSON body. Include individualAccount or companyAccount.'),
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject }
    return neonRequest(context.auth, '/accounts', { method: 'POST', body: props.data })
  },
})

const updateAccountAction = updateAction('update_account', 'Update Account', '/accounts', 'Account ID', 'Update a Neon CRM account by ID.')
const deleteAccountAction = deleteAction('delete_account', 'Delete Account', '/accounts', 'Account ID', 'Delete a Neon CRM account by ID.')

const listAccountContactsAction = createAction({
  name: 'list_account_contacts',
  displayName: 'List Account Contacts',
  description: 'List contacts for one Neon CRM account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string; currentPage?: number }
    return neonRequest(context.auth, `/accounts/${encodeURIComponent(props.accountId)}/contacts`, { query: { currentPage: props.currentPage } })
  },
})

const createAccountContactAction = postAction(
  'create_account_contact',
  'Create Account Contact',
  (props) => `/accounts/${encodeURIComponent(String(props.accountId))}/contacts`,
  { accountId: Property.ShortText({ displayName: 'Account ID', required: true }) },
  'Create a contact under a Neon CRM account.',
)

const getAccountContactAction = createAction({
  name: 'get_account_contact',
  displayName: 'Get Account Contact',
  description: 'Get one contact under a Neon CRM account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string; contactId: string }
    return neonRequest(context.auth, `/accounts/${encodeURIComponent(props.accountId)}/contacts/${encodeURIComponent(props.contactId)}`)
  },
})

const updateAccountContactAction = nestedUpdateAction(
  'update_account_contact',
  'Update Account Contact',
  (props) => `/accounts/${encodeURIComponent(String(props.accountId))}/contacts/${encodeURIComponent(String(props.contactId))}`,
  {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  'Update a Neon CRM account contact.',
)

const deleteAccountContactAction = nestedDeleteAction(
  'delete_account_contact',
  'Delete Account Contact',
  (props) => `/accounts/${encodeURIComponent(String(props.accountId))}/contacts/${encodeURIComponent(String(props.contactId))}`,
  {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  'Delete a Neon CRM account contact.',
)

const linkAccountsAction = postAction('link_accounts', 'Link Accounts', () => '/accounts/link', {}, 'Link Neon CRM accounts using the provider request body.')
const unlinkAccountsAction = postAction('unlink_accounts', 'Unlink Accounts', () => '/accounts/unlink', {}, 'Unlink Neon CRM accounts using the provider request body.')

const listAccountDonationsAction = createAction({
  name: 'list_account_donations',
  displayName: 'List Account Donations',
  description: 'List donations for one Neon CRM account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
    sortColumn: Property.StaticDropdown({
      displayName: 'Sort Column',
      required: false,
      options: { options: [
        { label: 'Date', value: 'date' },
        { label: 'Amount', value: 'amount' },
      ] },
    }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [
        { label: 'Descending', value: 'DESC' },
        { label: 'Ascending', value: 'ASC' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string; currentPage?: number; sortColumn?: string; sortDirection?: string }
    return neonRequest(context.auth, `/accounts/${encodeURIComponent(props.accountId)}/donations`, {
      query: { currentPage: props.currentPage, sortColumn: props.sortColumn, sortDirection: props.sortDirection },
    })
  },
})

const searchDonationsAction = searchAction('search_donations', 'Search Donations', '/donations/search', 'Search donations, pledges, and pledge payments using Neon CRM SearchRequest fields.')
const getDonationAction = getAction('get_donation', 'Get Donation', '/donations', 'Donation ID', 'Get a Neon CRM donation by ID.')

const createDonationAction = createAction({
  name: 'create_donation',
  displayName: 'Create Donation',
  description: 'Create a donation in Neon CRM.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Donation Data', 'Neon CRM Donation JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject }
    return neonRequest(context.auth, '/donations', { method: 'POST', body: props.data })
  },
})

const updateDonationAction = updateAction('update_donation', 'Update Donation', '/donations', 'Donation ID', 'Update a Neon CRM donation.')
const deleteDonationAction = deleteAction('delete_donation', 'Delete Donation', '/donations', 'Donation ID', 'Delete a Neon CRM donation.')

const addDonationPaymentAction = createAction({
  name: 'add_donation_payment',
  displayName: 'Add Donation Payment',
  description: 'Add a payment to a Neon CRM donation.',
  requireAuth: true,
  props: {
    donationId: Property.ShortText({ displayName: 'Donation ID', required: true }),
    data: jsonDataProp('Payment Data', 'Neon CRM donation payment JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { donationId: string; data: JsonObject }
    return neonRequest(context.auth, `/donations/${encodeURIComponent(props.donationId)}/payments`, { method: 'POST', body: props.data })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Neon CRM campaigns.',
  requireAuth: true,
  props: {
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { currentPage?: number }
    return neonRequest(context.auth, '/campaigns', { query: { currentPage: props.currentPage } })
  },
})

const getCampaignAction = getAction('get_campaign', 'Get Campaign', '/campaigns', 'Campaign ID', 'Get a Neon CRM campaign.')
const createCampaignAction = postAction('create_campaign', 'Create Campaign', () => '/campaigns', {}, 'Create a Neon CRM campaign.')
const updateCampaignAction = updateAction('update_campaign', 'Update Campaign', '/campaigns', 'Campaign ID', 'Update a Neon CRM campaign.')
const deleteCampaignAction = deleteAction('delete_campaign', 'Delete Campaign', '/campaigns', 'Campaign ID', 'Delete a Neon CRM campaign.')

const getCampaignP2pAction = createAction({
  name: 'get_campaign_p2p',
  displayName: 'Get Campaign P2P',
  description: 'Get peer-to-peer fundraising details for a Neon CRM campaign.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { campaignId: string }
    return neonRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaignId)}/p2p`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Neon CRM events with optional pagination.',
  requireAuth: true,
  props: {
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { currentPage?: number }
    return neonRequest(context.auth, '/events', { query: { currentPage: props.currentPage } })
  },
})

const getEventAction = getAction('get_event', 'Get Event', '/events', 'Event ID', 'Get a Neon CRM event by ID.')

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create an event in Neon CRM.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Event Data', 'Neon CRM Event JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject }
    return neonRequest(context.auth, '/events', { method: 'POST', body: props.data })
  },
})

const updateEventAction = updateAction('update_event', 'Update Event', '/events', 'Event ID', 'Update a Neon CRM event.')
const deleteEventAction = deleteAction('delete_event', 'Delete Event', '/events', 'Event ID', 'Delete a Neon CRM event.')
const searchEventsAction = searchAction('search_events', 'Search Events', '/events/search', 'Search Neon CRM events using SearchRequest fields.')

const listEventAttendeesAction = createAction({
  name: 'list_event_attendees',
  displayName: 'List Event Attendees',
  description: 'List attendees for a Neon CRM event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; currentPage?: number }
    return neonRequest(context.auth, `/events/${encodeURIComponent(props.eventId)}/attendees`, { query: { currentPage: props.currentPage } })
  },
})

const listEventRegistrationsAction = createAction({
  name: 'list_event_registrations',
  displayName: 'List Event Registrations',
  description: 'List registrations for a Neon CRM event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; currentPage?: number }
    return neonRequest(context.auth, `/events/${encodeURIComponent(props.eventId)}/eventRegistrations`, { query: { currentPage: props.currentPage } })
  },
})

const listEventTicketsAction = createAction({
  name: 'list_event_tickets',
  displayName: 'List Event Tickets',
  description: 'List ticket options for a Neon CRM event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string }
    return neonRequest(context.auth, `/events/${encodeURIComponent(props.eventId)}/tickets`)
  },
})

const createEventTicketAction = postAction(
  'create_event_ticket',
  'Create Event Ticket',
  (props) => `/events/${encodeURIComponent(String(props.eventId))}/tickets`,
  { eventId: Property.ShortText({ displayName: 'Event ID', required: true }) },
  'Create a ticket option for a Neon CRM event.',
)

const getEventTicketAction = createAction({
  name: 'get_event_ticket',
  displayName: 'Get Event Ticket',
  description: 'Get one Neon CRM event ticket option.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; ticketId: string }
    return neonRequest(context.auth, `/events/${encodeURIComponent(props.eventId)}/tickets/${encodeURIComponent(props.ticketId)}`)
  },
})

const updateEventTicketAction = nestedUpdateAction(
  'update_event_ticket',
  'Update Event Ticket',
  (props) => `/events/${encodeURIComponent(String(props.eventId))}/tickets/${encodeURIComponent(String(props.ticketId))}`,
  {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
  },
  'Update a Neon CRM event ticket option.',
)

const deleteEventTicketAction = nestedDeleteAction(
  'delete_event_ticket',
  'Delete Event Ticket',
  (props) => `/events/${encodeURIComponent(String(props.eventId))}/tickets/${encodeURIComponent(String(props.ticketId))}`,
  {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    ticketId: Property.ShortText({ displayName: 'Ticket ID', required: true }),
  },
  'Delete a Neon CRM event ticket option.',
)

const listAccountEventRegistrationsAction = createAction({
  name: 'list_account_event_registrations',
  displayName: 'List Account Event Registrations',
  description: 'List event registrations for one Neon CRM account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: false }),
    currentPage: Property.Number({ displayName: 'Current Page', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { accountId: string; eventId?: string; currentPage?: number }
    return neonRequest(context.auth, `/accounts/${encodeURIComponent(props.accountId)}/eventRegistrations`, {
      query: { eventId: props.eventId, currentPage: props.currentPage },
    })
  },
})

const createEventRegistrationAction = postAction('create_event_registration', 'Create Event Registration', () => '/eventRegistrations', {}, 'Create a Neon CRM event registration.')
const calculateEventRegistrationAction = postAction('calculate_event_registration', 'Calculate Event Registration', () => '/eventRegistrations/calculate', {}, 'Calculate a Neon CRM event registration total.')
const getEventRegistrationAction = getAction('get_event_registration', 'Get Event Registration', '/eventRegistrations', 'Registration ID', 'Get a Neon CRM event registration.')
const updateEventRegistrationAction = updateAction('update_event_registration', 'Update Event Registration', '/eventRegistrations', 'Registration ID', 'Update a Neon CRM event registration.')
const deleteEventRegistrationAction = deleteAction('delete_event_registration', 'Delete Event Registration', '/eventRegistrations', 'Registration ID', 'Delete a Neon CRM event registration.')

const addEventRegistrationPaymentAction = createAction({
  name: 'add_event_registration_payment',
  displayName: 'Add Event Registration Payment',
  description: 'Add a payment to a Neon CRM event registration.',
  requireAuth: true,
  props: {
    registrationId: Property.ShortText({ displayName: 'Registration ID', required: true }),
    data: jsonDataProp('Payment Data', 'Neon CRM event registration payment JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { registrationId: string; data: JsonObject }
    return neonRequest(context.auth, `/eventRegistrations/${encodeURIComponent(props.registrationId)}/payments`, { method: 'POST', body: props.data })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Neon CRM webhook subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return neonRequest(context.auth, '/webhooks')
  },
})

const getWebhookAction = getAction('get_webhook', 'Get Webhook', '/webhooks', 'Webhook ID', 'Get a Neon CRM webhook subscription.')

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Neon CRM webhook subscription.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    objectEvents: Property.Array({ displayName: 'Object Events', description: `Examples: ${webhookEventOptions.join(', ')}.`, required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional Neon CRM webhook fields using API field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { url: string; objectEvents: string[]; additionalFields?: JsonObject }
    return neonRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: cleanObject({
        ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
        url: props.url,
        objectEvents: props.objectEvents,
      }),
    })
  },
})

const updateWebhookAction = updateAction('update_webhook', 'Update Webhook', '/webhooks', 'Webhook ID', 'Update a Neon CRM webhook subscription.')
const deleteWebhookAction = deleteAction('delete_webhook', 'Delete Webhook', '/webhooks', 'Webhook ID', 'Delete a Neon CRM webhook subscription.')

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Neon CRM webhook payloads. The trigger can create a Neon CRM webhook subscription on enable.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    createSubscription: Property.Checkbox({ displayName: 'Create Subscription', description: 'Create a Neon CRM webhook using this trigger URL on enable.', required: false, defaultValue: false }),
    objectEvents: Property.Array({ displayName: 'Object Events', description: `Used when Create Subscription is enabled. Examples: ${webhookEventOptions.join(', ')}.`, required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Webhook Fields', required: false }),
  },
  sampleData: { objectEvent: 'CREATE_DONATION', objectId: '12345' },
  async onEnable(context) {
    const props = context.propsValue as { createSubscription?: boolean; objectEvents?: string[]; additionalFields?: JsonObject }
    if (!props.createSubscription) return
    const response = await neonRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: cleanObject({
        ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
        url: context.webhookUrl,
        objectEvents: props.objectEvents && props.objectEvents.length > 0 ? props.objectEvents : ['CREATE_DONATION'],
      }),
    })
    if (isRecord(response) && hasValue(response.id)) await context.store.put('webhookId', String(response.id))
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (typeof webhookId === 'string' && webhookId) {
      await neonRequest(context.auth, `/webhooks/${encodeURIComponent(webhookId)}`, { method: 'DELETE' })
    }
    await context.store.delete('webhookId')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const neoncrm = createPiece({
  displayName: 'Neon CRM',
  description: 'Nonprofit CRM for accounts, donations, events, registrations, and webhook subscriptions.',
  logoUrl: 'https://weavz.io/integrations/neoncrm.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.BasicAuth({
    displayName: 'Neon CRM Authentication',
    description: 'Use your Neon CRM organization ID as username and an API key as password.',
    required: true,
    username: {
      displayName: 'Organization ID',
      description: 'Neon CRM organization/instance ID.',
    },
    password: {
      displayName: 'API Key',
      description: 'API key associated with a Neon CRM user.',
    },
  }),
  actions: [
    searchAccountsAction,
    getAccountAction,
    createAccountAction,
    updateAccountAction,
    deleteAccountAction,
    listAccountContactsAction,
    createAccountContactAction,
    getAccountContactAction,
    updateAccountContactAction,
    deleteAccountContactAction,
    linkAccountsAction,
    unlinkAccountsAction,
    listAccountDonationsAction,
    searchDonationsAction,
    getDonationAction,
    createDonationAction,
    updateDonationAction,
    deleteDonationAction,
    addDonationPaymentAction,
    listCampaignsAction,
    getCampaignAction,
    createCampaignAction,
    updateCampaignAction,
    deleteCampaignAction,
    getCampaignP2pAction,
    listEventsAction,
    getEventAction,
    createEventAction,
    updateEventAction,
    deleteEventAction,
    searchEventsAction,
    listEventAttendeesAction,
    listEventRegistrationsAction,
    listEventTicketsAction,
    createEventTicketAction,
    getEventTicketAction,
    updateEventTicketAction,
    deleteEventTicketAction,
    listAccountEventRegistrationsAction,
    createEventRegistrationAction,
    calculateEventRegistrationAction,
    getEventRegistrationAction,
    updateEventRegistrationAction,
    deleteEventRegistrationAction,
    addEventRegistrationPaymentAction,
    listWebhooksAction,
    getWebhookAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
