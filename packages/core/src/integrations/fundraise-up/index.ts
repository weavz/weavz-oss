import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.fundraiseup.com/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    url.searchParams.set(key, String(value))
  }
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

async function fundraiseUpRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(auth, 'Fundraise Up API key')}`,
      ...(options.method && options.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Fundraise Up API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function pagingProps() {
  return {
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of records to return.', required: false, defaultValue: 25 }),
    startingAfter: Property.ShortText({ displayName: 'Starting After', description: 'Cursor ID for forward pagination.', required: false }),
    endingBefore: Property.ShortText({ displayName: 'Ending Before', description: 'Cursor ID for backward pagination.', required: false }),
    livemode: Property.Checkbox({ displayName: 'Live Mode', required: false }),
  }
}

function listAction(name: string, displayName: string, path: string, description: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...pagingProps(), ...extraProps },
    async run(context) {
      const props = context.propsValue as JsonObject
      return fundraiseUpRequest(context.auth, path, {
        query: {
          limit: props.limit,
          starting_after: props.startingAfter,
          ending_before: props.endingBefore,
          livemode: props.livemode,
          created: props.created,
          include: props.include,
          types: props.types,
          campaign: props.campaign,
          designation: props.designation,
          repeat: props.repeat,
        },
      })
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
      livemode: Property.Checkbox({ displayName: 'Live Mode', required: false }),
      include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated related objects to include where supported.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; livemode?: boolean; include?: string }
      return fundraiseUpRequest(context.auth, path(props.id), { query: { livemode: props.livemode, include: props.include } })
    },
  })
}

function bodyAction(name: string, displayName: string, path: (props: JsonObject) => string, method: string, description: string, props: Record<string, any>) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as JsonObject
      return fundraiseUpRequest(context.auth, path(values), { method, body: isRecord(values.body) ? values.body : {} })
    },
  })
}

const listDonationsAction = listAction('list_donations', 'List Donations', '/donations', 'List Fundraise Up donations with cursor pagination.', {
  created: Property.ShortText({ displayName: 'Created Filter', description: 'Fundraise Up created timestamp filter expression.', required: false }),
  include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated related objects to include.', required: false }),
})
const getDonationAction = getAction('get_donation', 'Get Donation', (id) => `/donations/${encodeURIComponent(id)}`, 'Donation ID', 'Get one Fundraise Up donation.')
const createDonationAction = bodyAction('create_donation', 'Create Donation', () => '/donations', 'POST', 'Create an offline/imported Fundraise Up donation using the documented request body.', {
  body: Property.Json({ displayName: 'Donation Body', description: 'Fundraise Up CreateDonation request body.', required: true }),
})
const updateDonationAction = bodyAction('update_donation', 'Update Donation', (props) => `/donations/${encodeURIComponent(String(props.id))}`, 'POST', 'Update a Fundraise Up donation.', {
  id: Property.ShortText({ displayName: 'Donation ID', required: true }),
  body: Property.Json({ displayName: 'Donation Update Body', required: true }),
})
const getDonationFeeAction = createAction({
  name: 'get_donation_fee',
  displayName: 'Get Donation Fee',
  description: 'Calculate the Fundraise Up fee for an amount and currency.',
  requireAuth: true,
  props: {
    amount: Property.Number({ displayName: 'Amount', description: 'Amount in minor units.', required: true }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'Three-letter currency code.', required: true }),
    livemode: Property.Checkbox({ displayName: 'Live Mode', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { amount: number; currency: string; livemode?: boolean }
    return fundraiseUpRequest(context.auth, '/donations/fee', { query: props as unknown as JsonObject })
  },
})

const listSupportersAction = listAction('list_supporters', 'List Supporters', '/supporters', 'List Fundraise Up supporters.', {
  created: Property.ShortText({ displayName: 'Created Filter', required: false }),
})
const getSupporterAction = getAction('get_supporter', 'Get Supporter', (id) => `/supporters/${encodeURIComponent(id)}`, 'Supporter ID', 'Get one Fundraise Up supporter.')
const listRecurringPlansAction = listAction('list_recurring_plans', 'List Recurring Plans', '/recurring_plans', 'List recurring donation plans.', {
  created: Property.ShortText({ displayName: 'Created Filter', required: false }),
})
const getRecurringPlanAction = getAction('get_recurring_plan', 'Get Recurring Plan', (id) => `/recurring_plans/${encodeURIComponent(id)}`, 'Recurring Plan ID', 'Get one recurring donation plan.')
const listEventsAction = listAction('list_events', 'List Audit Events', '/events', 'List Fundraise Up audit log events.', {
  created: Property.ShortText({ displayName: 'Created Filter', required: false }),
  types: Property.ShortText({ displayName: 'Types', description: 'Comma-separated event types.', required: false }),
})
const listFundraisersAction = listAction('list_fundraisers', 'List Fundraisers', '/fundraisers', 'List peer-to-peer fundraisers.', {
  created: Property.ShortText({ displayName: 'Created Filter', required: false }),
})
const createFundraiserAction = bodyAction('create_fundraiser', 'Create Fundraiser', () => '/fundraisers', 'POST', 'Create a Fundraise Up fundraiser.', {
  body: Property.Json({ displayName: 'Fundraiser Body', required: true }),
})
const updateFundraiserAction = bodyAction('update_fundraiser', 'Update Fundraiser', (props) => `/fundraisers/${encodeURIComponent(String(props.id))}`, 'POST', 'Update a Fundraise Up fundraiser.', {
  id: Property.ShortText({ displayName: 'Fundraiser ID', required: true }),
  body: Property.Json({ displayName: 'Fundraiser Update Body', required: true }),
})
const createSupporterPortalLinkAction = bodyAction('create_supporter_portal_link', 'Create Supporter Portal Link', (props) => `/donor_portal/access_links/supporters/${encodeURIComponent(String(props.supporterId))}`, 'POST', 'Create a Donor Portal access link for a supporter.', {
  supporterId: Property.ShortText({ displayName: 'Supporter ID', required: true }),
  body: Property.Json({ displayName: 'Access Link Body', description: 'Optional access link request body.', required: false }),
})
const createDonationUpgradeLinkAction = createAction({
  name: 'create_donation_upgrade_link',
  displayName: 'Create Donation Upgrade Link',
  description: 'Create an upgrade link for a one-time donation.',
  requireAuth: true,
  props: { donationId: Property.ShortText({ displayName: 'Donation ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { donationId: string }
    return fundraiseUpRequest(context.auth, `/upgrade_links/donations/${encodeURIComponent(props.donationId)}`, { method: 'POST' })
  },
})

const newDonationTrigger = createTrigger({
  name: 'new_donation',
  displayName: 'New Donation',
  description: 'Triggers when Fundraise Up returns a donation created after the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Poll Limit', required: false, defaultValue: 25 }),
    livemode: Property.Checkbox({ displayName: 'Live Mode', required: false }),
  },
  sampleData: { id: 'D123', amount: 5000, currency: 'USD' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { limit?: number; livemode?: boolean }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await fundraiseUpRequest(context.auth, '/donations', { query: { limit: props.limit ?? 25, livemode: props.livemode } })
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray((result as JsonObject).data) ? (result as JsonObject).data as JsonObject[] : []
    return items.filter((item) => typeof item.created_at === 'string' && new Date(item.created_at) > new Date(lastPoll))
  },
})

export const fundraiseUp = createPiece({
  displayName: 'Fundraise Up',
  description: 'AI-optimized fundraising platform for donations, supporters, recurring plans, and donor portal links.',
  logoUrl: 'https://weavz.io/integrations/fundraise-up.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'Fundraise Up API Key',
    description: 'REST API key from the Fundraise Up Dashboard.',
    required: true,
  }),
  actions: [
    listDonationsAction,
    getDonationAction,
    createDonationAction,
    updateDonationAction,
    getDonationFeeAction,
    listSupportersAction,
    getSupporterAction,
    listRecurringPlansAction,
    getRecurringPlanAction,
    listEventsAction,
    listFundraisersAction,
    createFundraiserAction,
    updateFundraiserAction,
    createSupporterPortalLinkAction,
    createDonationUpgradeLinkAction,
  ],
  triggers: [newDonationTrigger],
})
