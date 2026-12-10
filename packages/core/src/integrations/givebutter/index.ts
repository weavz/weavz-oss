import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type RequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
}

const BASE_URL = 'https://api.givebutter.com/v1'

const webhookEvents = [
  'campaign.created',
  'campaign.updated',
  'ticket.created',
  'transaction.succeeded',
  'contact.created',
  'plan.canceled',
  'plan.created',
  'plan.failed',
  'plan.paused',
  'plan.resumed',
  'plan.updated',
  'refund.created',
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
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function authHeader(auth: unknown): string {
  return `Bearer ${secretTextValue(auth, 'Givebutter API key')}`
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

async function givebutterRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: authHeader(auth),
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Givebutter API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const pagingProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
}

const contactFields = {
  firstName: Property.ShortText({ displayName: 'First Name', required: false }),
  lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
  email: Property.ShortText({ displayName: 'Email', required: false }),
  phone: Property.ShortText({ displayName: 'Phone', required: false }),
  externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional Givebutter contact fields using API field names.', required: false }),
}

function contactBody(props: JsonObject): JsonObject {
  return cleanObject({
    ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
    first_name: props.firstName,
    last_name: props.lastName,
    email: props.email,
    phone: props.phone,
    external_id: props.externalId,
  })
}

function jsonDataProp(displayName = 'Data', description = 'Provider-native JSON request body.'): ReturnType<typeof Property.Json> {
  return Property.Json({ displayName, description, required: true })
}

function simpleListAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...pagingProps,
    },
    async run(context) {
      const props = context.propsValue as { page?: number; perPage?: number }
      return givebutterRequest(context.auth, path, { query: { page: props.page, per_page: props.perPage } })
    },
  })
}

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List donor contacts with explicit pagination.',
  requireAuth: true,
  props: {
    ...pagingProps,
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; perPage?: number; search?: string }
    return givebutterRequest(context.auth, '/contacts', { query: { page: props.page, per_page: props.perPage, search: props.search } })
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get one Givebutter contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { contactId: number }
    return givebutterRequest(context.auth, `/contacts/${props.contactId}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a donor/contact record in Givebutter.',
  requireAuth: true,
  props: contactFields,
  async run(context) {
    return givebutterRequest(context.auth, '/contacts', { method: 'POST', body: contactBody(context.propsValue as JsonObject) })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a donor/contact record in Givebutter.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    ...contactFields,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { contactId: number }
    return givebutterRequest(context.auth, `/contacts/${props.contactId}`, { method: 'PUT', body: contactBody(props) })
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a Givebutter contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { contactId: number }
    return givebutterRequest(context.auth, `/contacts/${props.contactId}`, { method: 'DELETE' })
  },
})

const restoreContactAction = createAction({
  name: 'restore_contact',
  displayName: 'Restore Contact',
  description: 'Restore a deleted Givebutter contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { contactId: number }
    return givebutterRequest(context.auth, `/contacts/${props.contactId}/restore`, { method: 'PATCH' })
  },
})

function tagAction(name: string, displayName: string, method: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} for a Givebutter contact.`,
    requireAuth: true,
    props: {
      contactId: Property.Number({ displayName: 'Contact ID', required: true }),
      tags: Property.Array({ displayName: 'Tags', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { contactId: number; tags: unknown[] }
      return givebutterRequest(context.auth, `/contacts/${props.contactId}/tags`, { method, body: { tags: props.tags } })
    },
  })
}

const listCampaignsAction = simpleListAction('list_campaigns', 'List Campaigns', '/campaigns', 'List fundraising campaigns with pagination.')

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get a Givebutter campaign by ID or code.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string }
    return givebutterRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}`)
  },
})

function campaignBody(props: JsonObject): JsonObject {
  return cleanObject({
    ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
    title: props.title,
    description: props.description,
    goal: props.goal,
    starts_at: props.startsAt,
    ends_at: props.endsAt,
  })
}

const campaignProps = {
  title: Property.ShortText({ displayName: 'Title', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  goal: Property.Number({ displayName: 'Goal Amount', required: false }),
  startsAt: Property.ShortText({ displayName: 'Starts At', description: 'ISO 8601 date/time.', required: false }),
  endsAt: Property.ShortText({ displayName: 'Ends At', description: 'ISO 8601 date/time.', required: false }),
  additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional Givebutter campaign fields using API field names.', required: false }),
}

const createCampaignAction = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a fundraising campaign in Givebutter.',
  requireAuth: true,
  props: campaignProps,
  async run(context) {
    return givebutterRequest(context.auth, '/campaigns', { method: 'POST', body: campaignBody(context.propsValue as JsonObject) })
  },
})

const updateCampaignAction = createAction({
  name: 'update_campaign',
  displayName: 'Update Campaign',
  description: 'Update a Givebutter fundraising campaign.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    ...campaignProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { campaign: string }
    return givebutterRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}`, { method: 'PUT', body: campaignBody(props) })
  },
})

const deleteCampaignAction = createAction({
  name: 'delete_campaign',
  displayName: 'Delete Campaign',
  description: 'Delete a Givebutter campaign.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string }
    return givebutterRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}`, { method: 'DELETE' })
  },
})

function childListAction(name: string, displayName: string, path: (props: JsonObject) => string, parentProp: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...parentProp,
      ...pagingProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { page?: number; perPage?: number }
      return givebutterRequest(context.auth, path(props), { query: { page: props.page, per_page: props.perPage } })
    },
  })
}

function jsonCreateAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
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
      return givebutterRequest(context.auth, path(props), { method: 'POST', body: props.data })
    },
  })
}

function jsonUpdateAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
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
      return givebutterRequest(context.auth, path(props), { method: 'PUT', body: props.data })
    },
  })
}

function deleteByPathAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: propsDef,
    async run(context) {
      return givebutterRequest(context.auth, path(context.propsValue as JsonObject), { method: 'DELETE' })
    },
  })
}

const listCampaignMembersAction = childListAction(
  'list_campaign_members',
  'List Campaign Members',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/members`,
  { campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }) },
  'List members/fundraisers for a Givebutter campaign.',
)

const getCampaignMemberAction = createAction({
  name: 'get_campaign_member',
  displayName: 'Get Campaign Member',
  description: 'Get one Givebutter campaign member.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string; memberId: number }
    return givebutterRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}/members/${props.memberId}`)
  },
})

const deleteCampaignMemberAction = deleteByPathAction(
  'delete_campaign_member',
  'Delete Campaign Member',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/members/${props.memberId}`,
  {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    memberId: Property.Number({ displayName: 'Member ID', required: true }),
  },
  'Delete a Givebutter campaign member.',
)

const listCampaignTeamsAction = childListAction(
  'list_campaign_teams',
  'List Campaign Teams',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/teams`,
  { campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }) },
  'List teams for a Givebutter campaign.',
)

const getCampaignTeamAction = createAction({
  name: 'get_campaign_team',
  displayName: 'Get Campaign Team',
  description: 'Get one Givebutter campaign team.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    teamId: Property.Number({ displayName: 'Team ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string; teamId: number }
    return givebutterRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}/teams/${props.teamId}`)
  },
})

const deleteCampaignTeamAction = deleteByPathAction(
  'delete_campaign_team',
  'Delete Campaign Team',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/teams/${props.teamId}`,
  {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    teamId: Property.Number({ displayName: 'Team ID', required: true }),
  },
  'Delete a Givebutter campaign team.',
)

const listDiscountCodesAction = childListAction(
  'list_discount_codes',
  'List Discount Codes',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/discount-codes`,
  { campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }) },
  'List discount codes for a Givebutter campaign.',
)

const getDiscountCodeAction = createAction({
  name: 'get_discount_code',
  displayName: 'Get Discount Code',
  description: 'Get one Givebutter campaign discount code.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    discountCodeId: Property.Number({ displayName: 'Discount Code ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string; discountCodeId: number }
    return givebutterRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}/discount-codes/${props.discountCodeId}`)
  },
})

const createDiscountCodeAction = jsonCreateAction(
  'create_discount_code',
  'Create Discount Code',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/discount-codes`,
  { campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }) },
  'Create a discount code for a Givebutter campaign.',
)

const updateDiscountCodeAction = jsonUpdateAction(
  'update_discount_code',
  'Update Discount Code',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/discount-codes/${props.discountCodeId}`,
  {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    discountCodeId: Property.Number({ displayName: 'Discount Code ID', required: true }),
  },
  'Update a Givebutter campaign discount code.',
)

const deleteDiscountCodeAction = deleteByPathAction(
  'delete_discount_code',
  'Delete Discount Code',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/discount-codes/${props.discountCodeId}`,
  {
    campaign: Property.ShortText({ displayName: 'Campaign ID or Code', required: true }),
    discountCodeId: Property.Number({ displayName: 'Discount Code ID', required: true }),
  },
  'Delete a Givebutter campaign discount code.',
)

const listTransactionsAction = simpleListAction('list_transactions', 'List Transactions', '/transactions', 'List transactions/donations with pagination.')
const listRecurringPlansAction = simpleListAction('list_recurring_plans', 'List Recurring Plans', '/plans', 'List recurring donation plans with pagination.')
const listTicketsAction = simpleListAction('list_tickets', 'List Tickets', '/tickets', 'List event tickets with pagination.')
const listFundsAction = simpleListAction('list_funds', 'List Funds', '/funds', 'List funds with pagination.')
const listMessagesAction = simpleListAction('list_messages', 'List Messages', '/messages', 'List supporter messages with pagination.')
const listPayoutsAction = simpleListAction('list_payouts', 'List Payouts', '/payouts', 'List Givebutter payouts with pagination.')
const listHouseholdsAction = simpleListAction('list_households', 'List Households', '/households', 'List donor households with pagination.')

function idGetAction(name: string, displayName: string, pathPrefix: string, idDisplayName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.Number({ displayName: idDisplayName, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: number }
      return givebutterRequest(context.auth, `${pathPrefix}/${props.id}`)
    },
  })
}

const getTransactionAction = idGetAction('get_transaction', 'Get Transaction', '/transactions', 'Transaction ID', 'Get one transaction/donation by ID.')
const getRecurringPlanAction = idGetAction('get_recurring_plan', 'Get Recurring Plan', '/plans', 'Plan ID', 'Get one recurring donation plan by ID.')
const getTicketAction = idGetAction('get_ticket', 'Get Ticket', '/tickets', 'Ticket ID', 'Get one event ticket by ID.')
const getFundAction = idGetAction('get_fund', 'Get Fund', '/funds', 'Fund ID', 'Get one Givebutter fund by ID.')
const getPayoutAction = idGetAction('get_payout', 'Get Payout', '/payouts', 'Payout ID', 'Get one Givebutter payout by ID.')
const getMessageAction = idGetAction('get_message', 'Get Message', '/messages', 'Message ID', 'Get one Givebutter message by ID.')
const getHouseholdAction = idGetAction('get_household', 'Get Household', '/households', 'Household ID', 'Get one Givebutter household by ID.')

const createTransactionAction = createAction({
  name: 'create_transaction',
  displayName: 'Create Transaction',
  description: 'Create an offline transaction/donation in Givebutter.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Transaction Data', 'Givebutter StoreTransactionRequest JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject }
    return givebutterRequest(context.auth, '/transactions', { method: 'POST', body: props.data })
  },
})

const updateTransactionAction = createAction({
  name: 'update_transaction',
  displayName: 'Update Transaction',
  description: 'Update a Givebutter transaction/donation by ID.',
  requireAuth: true,
  props: {
    transactionId: Property.Number({ displayName: 'Transaction ID', required: true }),
    data: jsonDataProp('Transaction Data', 'Givebutter transaction update JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { transactionId: number; data: JsonObject }
    return givebutterRequest(context.auth, `/transactions/${props.transactionId}`, { method: 'PUT', body: props.data })
  },
})

const createFundAction = jsonCreateAction('create_fund', 'Create Fund', () => '/funds', {}, 'Create a Givebutter fund.')
const updateFundAction = jsonUpdateAction(
  'update_fund',
  'Update Fund',
  (props) => `/funds/${props.fundId}`,
  { fundId: Property.Number({ displayName: 'Fund ID', required: true }) },
  'Update a Givebutter fund.',
)
const deleteFundAction = deleteByPathAction(
  'delete_fund',
  'Delete Fund',
  (props) => `/funds/${props.fundId}`,
  { fundId: Property.Number({ displayName: 'Fund ID', required: true }) },
  'Delete a Givebutter fund.',
)

const createHouseholdAction = jsonCreateAction('create_household', 'Create Household', () => '/households', {}, 'Create a Givebutter household.')
const updateHouseholdAction = jsonUpdateAction(
  'update_household',
  'Update Household',
  (props) => `/households/${props.householdId}`,
  { householdId: Property.Number({ displayName: 'Household ID', required: true }) },
  'Update a Givebutter household.',
)
const deleteHouseholdAction = deleteByPathAction(
  'delete_household',
  'Delete Household',
  (props) => `/households/${props.householdId}`,
  { householdId: Property.Number({ displayName: 'Household ID', required: true }) },
  'Delete a Givebutter household.',
)

const listHouseholdContactsAction = childListAction(
  'list_household_contacts',
  'List Household Contacts',
  (props) => `/households/${props.householdId}/contacts`,
  { householdId: Property.Number({ displayName: 'Household ID', required: true }) },
  'List contacts associated with a Givebutter household.',
)

function householdContactAction(name: string, displayName: string, suffix: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in a Givebutter household.`,
    requireAuth: true,
    props: {
      householdId: Property.Number({ displayName: 'Household ID', required: true }),
      contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { householdId: number; contactId: number }
      return givebutterRequest(context.auth, `/households/${props.householdId}/contacts/${suffix}`, {
        method: 'POST',
        body: { contact_id: props.contactId },
      })
    },
  })
}

const listContactActivitiesAction = childListAction(
  'list_contact_activities',
  'List Contact Activities',
  (props) => `/contacts/${props.contactId}/activities`,
  { contactId: Property.Number({ displayName: 'Contact ID', required: true }) },
  'List Givebutter contact activities.',
)

const getContactActivityAction = createAction({
  name: 'get_contact_activity',
  displayName: 'Get Contact Activity',
  description: 'Get one Givebutter contact activity.',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    activityId: Property.Number({ displayName: 'Activity ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { contactId: number; activityId: number }
    return givebutterRequest(context.auth, `/contacts/${props.contactId}/activities/${props.activityId}`)
  },
})

const createContactActivityAction = jsonCreateAction(
  'create_contact_activity',
  'Create Contact Activity',
  (props) => `/contacts/${props.contactId}/activities`,
  { contactId: Property.Number({ displayName: 'Contact ID', required: true }) },
  'Create an activity on a Givebutter contact.',
)

const updateContactActivityAction = jsonUpdateAction(
  'update_contact_activity',
  'Update Contact Activity',
  (props) => `/contacts/${props.contactId}/activities/${props.activityId}`,
  {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    activityId: Property.Number({ displayName: 'Activity ID', required: true }),
  },
  'Update a Givebutter contact activity.',
)

const deleteContactActivityAction = deleteByPathAction(
  'delete_contact_activity',
  'Delete Contact Activity',
  (props) => `/contacts/${props.contactId}/activities/${props.activityId}`,
  {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
    activityId: Property.Number({ displayName: 'Activity ID', required: true }),
  },
  'Delete a Givebutter contact activity.',
)

const createCampaignTicketAction = createAction({
  name: 'create_campaign_ticket',
  displayName: 'Create Campaign Ticket',
  description: 'Create an event ticket for a Givebutter campaign.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Ticket Data', 'Givebutter campaign ticket JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject }
    return givebutterRequest(context.auth, '/campaign-items/tickets', { method: 'POST', body: props.data })
  },
})

const listWebhooksAction = simpleListAction('list_webhooks', 'List Webhooks', '/webhooks', 'List Givebutter webhook subscriptions.')

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Givebutter webhook subscription.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', description: `Allowed events include: ${webhookEvents.join(', ')}.`, required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { url: string; events: string[]; name?: string; enabled?: boolean }
    return givebutterRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: cleanObject({ url: props.url, events: props.events, name: props.name, enabled: props.enabled }),
    })
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a Givebutter webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.Number({ displayName: 'Webhook ID', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    events: Property.Array({ displayName: 'Events', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: number; url?: string; events?: string[]; name?: string; enabled?: boolean }
    return givebutterRequest(context.auth, `/webhooks/${props.webhookId}`, {
      method: 'PUT',
      body: cleanObject({ url: props.url, events: props.events, name: props.name, enabled: props.enabled }),
    })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Givebutter webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.Number({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: number }
    return givebutterRequest(context.auth, `/webhooks/${props.webhookId}`, { method: 'DELETE' })
  },
})

function headerValue(headers: unknown, name: string): string | undefined {
  if (!isRecord(headers)) return undefined
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  const value = match?.[1]
  return typeof value === 'string' ? value : undefined
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Givebutter webhook payloads. If a signing secret is provided, the Signature header must match it.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    createSubscription: Property.Checkbox({ displayName: 'Create Subscription', description: 'Create a Givebutter webhook subscription on enable using this trigger URL.', required: false, defaultValue: false }),
    events: Property.Array({ displayName: 'Events', description: `Used when Create Subscription is enabled. Allowed events include: ${webhookEvents.join(', ')}.`, required: false }),
    signingSecret: Property.ShortText({ displayName: 'Signing Secret', description: 'Optional Givebutter signing secret. Givebutter sends it in the Signature header.', required: false }),
  },
  sampleData: { event: 'transaction.succeeded', data: { id: 123, amount: 5000 } },
  async onEnable(context) {
    const props = context.propsValue as { createSubscription?: boolean; events?: string[] }
    if (!props.createSubscription) return
    const response = await givebutterRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: {
        url: context.webhookUrl,
        events: props.events && props.events.length > 0 ? props.events : ['transaction.succeeded'],
        name: 'Weavz webhook',
        enabled: true,
      },
    })
    if (isRecord(response) && hasValue(response.id)) await context.store.put('webhookId', String(response.id))
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId')
    if (typeof webhookId === 'string' && webhookId) {
      await givebutterRequest(context.auth, `/webhooks/${webhookId}`, { method: 'DELETE' })
    }
    await context.store.delete('webhookId')
  },
  async run(context) {
    const props = context.propsValue as { signingSecret?: string }
    const signature = headerValue(context.payload.headers, 'Signature')
    if (props.signingSecret && signature !== props.signingSecret) {
      throw new Error('Givebutter webhook signature did not match the configured signing secret.')
    }
    return [context.payload.body]
  },
})

export const givebutter = createPiece({
  displayName: 'Givebutter',
  description: 'Fundraising campaigns, donor contacts, transactions, tickets, recurring plans, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/givebutter.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Givebutter API key from Settings > Integrations > API Keys.',
    required: true,
  }),
  actions: [
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    restoreContactAction,
    tagAction('add_contact_tags', 'Add Contact Tags', 'POST'),
    tagAction('remove_contact_tags', 'Remove Contact Tags', 'DELETE'),
    tagAction('sync_contact_tags', 'Sync Contact Tags', 'PUT'),
    listContactActivitiesAction,
    getContactActivityAction,
    createContactActivityAction,
    updateContactActivityAction,
    deleteContactActivityAction,
    listCampaignsAction,
    getCampaignAction,
    createCampaignAction,
    updateCampaignAction,
    deleteCampaignAction,
    listCampaignMembersAction,
    getCampaignMemberAction,
    deleteCampaignMemberAction,
    listCampaignTeamsAction,
    getCampaignTeamAction,
    deleteCampaignTeamAction,
    listDiscountCodesAction,
    getDiscountCodeAction,
    createDiscountCodeAction,
    updateDiscountCodeAction,
    deleteDiscountCodeAction,
    listTransactionsAction,
    getTransactionAction,
    createTransactionAction,
    updateTransactionAction,
    listRecurringPlansAction,
    getRecurringPlanAction,
    listTicketsAction,
    getTicketAction,
    createCampaignTicketAction,
    listFundsAction,
    getFundAction,
    createFundAction,
    updateFundAction,
    deleteFundAction,
    listPayoutsAction,
    getPayoutAction,
    listMessagesAction,
    getMessageAction,
    listHouseholdsAction,
    getHouseholdAction,
    createHouseholdAction,
    updateHouseholdAction,
    deleteHouseholdAction,
    listHouseholdContactsAction,
    householdContactAction('associate_household_contact', 'Associate Household Contact', 'associate'),
    householdContactAction('disassociate_household_contact', 'Disassociate Household Contact', 'disassociate'),
    listWebhooksAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
