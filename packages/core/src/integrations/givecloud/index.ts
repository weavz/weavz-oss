import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type GivecloudAuth = { siteUrl: string; personalAccessToken: string }

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function authProps(auth: unknown): GivecloudAuth {
  const props = customAuthProps<GivecloudAuth>(auth, 'Givecloud authentication')
  if (!props.siteUrl || !props.personalAccessToken) throw new Error('Givecloud site URL and personal access token are required.')
  return { siteUrl: normalizePublicHttpsServiceUrl(props.siteUrl, 'Givecloud site URL'), personalAccessToken: props.personalAccessToken }
}

function normalizeAdminApiPath(path: string): string {
  if (!path.startsWith('/')) throw new Error('Givecloud API path must start with /admin/api/.')
  if (!path.startsWith('/admin/api/')) throw new Error('Givecloud API path must stay under /admin/api/.')
  return path
}

function givecloudUrl(siteUrl: string, path: string): URL {
  const url = new URL(`${siteUrl}${normalizeAdminApiPath(path)}`)
  if (!url.pathname.startsWith('/admin/api/')) throw new Error('Givecloud API path must stay under /admin/api/.')
  return url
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

async function givecloudRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const resolved = authProps(auth)
  const url = givecloudUrl(resolved.siteUrl, path)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${resolved.personalAccessToken}`,
      ...(options.method && options.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Givecloud API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listProps = {
  page: Property.Number({ displayName: 'Page', required: false }),
  filter: Property.Json({ displayName: 'Filter', description: 'Givecloud filter query object, sent as filter[field]=value.', required: false }),
  sort: Property.ShortText({ displayName: 'Sort', description: 'Sort field, prefix with - for descending.', required: false }),
}

function givecloudListAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: listProps,
    async run(context) {
      const props = context.propsValue as { page?: number; filter?: JsonObject; sort?: string }
      const query: JsonObject = { page: props.page, sort: props.sort }
      if (isRecord(props.filter)) {
        for (const [key, value] of Object.entries(props.filter)) query[`filter[${key}]`] = value
      }
      return givecloudRequest(context.auth, path, { query })
    },
  })
}

function givecloudGetAction(name: string, displayName: string, path: (id: string) => string, idLabel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: idLabel, required: true }) },
    async run(context) {
      const props = context.propsValue as { id: string }
      return givecloudRequest(context.auth, path(props.id))
    },
  })
}

const listSupportersAction = givecloudListAction('list_supporters', 'List Supporters', '/admin/api/v2/supporters', 'List Givecloud supporters.')
const getSupporterAction = givecloudGetAction('get_supporter', 'Get Supporter', (id) => `/admin/api/v2/supporters/${encodeURIComponent(id)}`, 'Supporter ID', 'Get one Givecloud supporter.')
const listContributionsAction = givecloudListAction('list_contributions', 'List Contributions', '/admin/api/v3/contributions', 'List Givecloud V3 contributions.')
const getContributionAction = givecloudGetAction('get_contribution', 'Get Contribution', (id) => `/admin/api/v3/contributions/${encodeURIComponent(id)}`, 'Contribution ID', 'Get one Givecloud V3 contribution.')
const listRecurringProfilesAction = givecloudListAction('list_recurring_profiles', 'List Recurring Profiles', '/admin/api/v2/recurring-profiles', 'List recurring profiles.')
const getRecurringProfileAction = givecloudGetAction('get_recurring_profile', 'Get Recurring Profile', (id) => `/admin/api/v2/recurring-profiles/${encodeURIComponent(id)}`, 'Recurring Profile ID', 'Get one recurring profile.')
const listProductsAction = givecloudListAction('list_products', 'List Products', '/admin/api/v2/products', 'List Givecloud products/funds.')
const listSponseesAction = givecloudListAction('list_sponsees', 'List Sponsees', '/admin/api/v2/sponsees', 'List sponsorship sponsees.')

const createWebhookPayloadAction = createAction({
  name: 'create_webhook_payload',
  displayName: 'Create Webhook Payload',
  description: 'POST to a Givecloud webhook management endpoint when enabled for the account.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Webhook Path', description: 'Givecloud admin API webhook path, for example /admin/api/v2/webhooks.', required: true }),
    body: Property.Json({ displayName: 'Webhook Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { path: string; body: JsonObject }
    return givecloudRequest(context.auth, props.path, { method: 'POST', body: props.body })
  },
})

const newContributionTrigger = createTrigger({
  name: 'new_contribution',
  displayName: 'New Contribution',
  description: 'Triggers when a Givecloud contribution ordered after the last poll is returned.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  sampleData: { id: 123, amount: 50, ordered_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await givecloudRequest(context.auth, '/admin/api/v3/contributions', { query: { 'filter[ordered_after]': lastPoll } })
    await context.store.put('lastPoll', new Date().toISOString())
    const data = isRecord(result) && Array.isArray(result.data) ? result.data : Array.isArray(result) ? result : []
    return data
  },
})

export const givecloud = createPiece({
  displayName: 'Givecloud',
  description: 'Donor-first fundraising platform with supporters, contributions, recurring profiles, products, and sponsorships.',
  logoUrl: 'https://weavz.io/integrations/givecloud.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Givecloud Personal Access Token',
    description: 'Use your Givecloud site URL and a Personal Access Token from My Profile.',
    required: true,
    props: {
      siteUrl: Property.ShortText({ displayName: 'Site URL', description: 'For example https://your-domain.givecloud.co', required: true }),
      personalAccessToken: PieceAuth.SecretText({ displayName: 'Personal Access Token', required: true }),
    },
  }),
  actions: [
    listSupportersAction,
    getSupporterAction,
    listContributionsAction,
    getContributionAction,
    listRecurringProfilesAction,
    getRecurringProfileAction,
    listProductsAction,
    listSponseesAction,
    createWebhookPayloadAction,
  ],
  triggers: [newContributionTrigger],
})
