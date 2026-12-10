import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://app.cognism.com/api/search'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function cognismRequest(apiKey: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Cognism API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function token(context: { auth: unknown }): string {
  return secretTextValue(context.auth, 'Cognism API key')
}

const searchContactsAction = createAction({
  name: 'search_contacts',
  displayName: 'Search Contacts',
  description: 'Search Cognism contacts using the official contact search request body. Results are previews; redeem IDs to access entitled data.',
  requireAuth: true,
  props: {
    filters: Property.Json({ displayName: 'Search Filters', description: 'Cognism contact search JSON body.', required: true }),
    indexSize: Property.Number({ displayName: 'Page Size', description: 'Number of records to return.', required: false, defaultValue: 25 }),
    lastReturnedKey: Property.ShortText({ displayName: 'Last Returned Key', description: 'Pagination key from the previous response.', required: false }),
  },
  async run(context) {
    const { filters, indexSize, lastReturnedKey } = context.propsValue as unknown as { filters: JsonObject; indexSize?: number; lastReturnedKey?: string }
    return cognismRequest(token(context), appendQuery('/contact/search', { indexSize: indexSize ?? 25, lastReturnedKey }), 'POST', filters)
  },
})

const searchAccountsAction = createAction({
  name: 'search_accounts',
  displayName: 'Search Accounts',
  description: 'Search Cognism accounts using the official account search request body.',
  requireAuth: true,
  props: {
    filters: Property.Json({ displayName: 'Search Filters', description: 'Cognism account search JSON body.', required: true }),
    indexSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    lastReturnedKey: Property.ShortText({ displayName: 'Last Returned Key', required: false }),
  },
  async run(context) {
    const { filters, indexSize, lastReturnedKey } = context.propsValue as unknown as { filters: JsonObject; indexSize?: number; lastReturnedKey?: string }
    return cognismRequest(token(context), appendQuery('/account/search', { indexSize: indexSize ?? 100, lastReturnedKey }), 'POST', filters)
  },
})

const redeemContactsAction = createAction({
  name: 'redeem_contacts',
  displayName: 'Redeem Contacts',
  description: 'Redeem Cognism contact IDs returned by search to access entitled contact data. Contact credits may be consumed.',
  requireAuth: true,
  props: {
    ids: Property.Array({ displayName: 'Contact IDs', description: 'Cognism contact IDs to redeem.', required: true }),
    mergePhonesAndLocations: Property.Checkbox({ displayName: 'Merge Phones And Locations', required: false, defaultValue: false }),
  },
  async run(context) {
    const { ids, mergePhonesAndLocations } = context.propsValue as unknown as { ids: string[]; mergePhonesAndLocations?: boolean }
    return cognismRequest(token(context), appendQuery('/contact/redeem', { mergePhonesAndLocations: mergePhonesAndLocations ?? false }), 'POST', { ids })
  },
})

const redeemAccountsAction = createAction({
  name: 'redeem_accounts',
  displayName: 'Redeem Accounts',
  description: 'Redeem Cognism account IDs returned by search to access entitled account data.',
  requireAuth: true,
  props: {
    ids: Property.Array({ displayName: 'Account IDs', required: true }),
    mergePhonesAndLocations: Property.Checkbox({ displayName: 'Merge Phones And Locations', required: false, defaultValue: false }),
  },
  async run(context) {
    const { ids, mergePhonesAndLocations } = context.propsValue as unknown as { ids: string[]; mergePhonesAndLocations?: boolean }
    return cognismRequest(token(context), appendQuery('/account/redeem', { mergePhonesAndLocations: mergePhonesAndLocations ?? false }), 'POST', { ids })
  },
})

const enrichContactAction = createAction({
  name: 'enrich_contact',
  displayName: 'Enrich Contact',
  description: 'Find the best matching Cognism contact from provided identifiers.',
  requireAuth: true,
  props: {
    identifiers: Property.Json({ displayName: 'Identifiers', description: 'Contact enrichment JSON, for example email, name, account, country, or LinkedIn URL fields.', required: true }),
  },
  async run(context) {
    const { identifiers } = context.propsValue as unknown as { identifiers: JsonObject }
    return cognismRequest(token(context), '/contact/enrich', 'POST', identifiers)
  },
})

const enrichAccountAction = createAction({
  name: 'enrich_account',
  displayName: 'Enrich Account',
  description: 'Find the best matching Cognism account from provided company identifiers.',
  requireAuth: true,
  props: {
    identifiers: Property.Json({ displayName: 'Identifiers', description: 'Account enrichment JSON, for example domain, name, country, or city.', required: true }),
  },
  async run(context) {
    const { identifiers } = context.propsValue as unknown as { identifiers: JsonObject }
    return cognismRequest(token(context), '/account/enrich', 'POST', identifiers)
  },
})

const getContactEntitlementsAction = createAction({
  name: 'get_contact_entitlements',
  displayName: 'Get Contact Entitlements',
  description: 'Get the contact data fields available to the Cognism API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cognismRequest(token(context), '/entitlement/contactEntitlementSubscription')
  },
})

const getAccountEntitlementsAction = createAction({
  name: 'get_account_entitlements',
  displayName: 'Get Account Entitlements',
  description: 'Get the account data fields available to the Cognism API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return cognismRequest(token(context), '/entitlement/accountEntitlementSubscription')
  },
})

const listFilterValuesAction = createAction({
  name: 'list_filter_values',
  displayName: 'List Filter Values',
  description: 'List supported Cognism filter values such as industries, job functions, regions, countries, seniority, or technologies.',
  requireAuth: true,
  props: {
    filter: Property.StaticDropdown({
      displayName: 'Filter',
      required: true,
      options: { options: [
        { label: 'Technologies', value: 'technologiesSearch' },
        { label: 'Management Levels', value: 'managementLevels' },
        { label: 'Company Sizes', value: 'companySizes' },
        { label: 'Industries', value: 'industries' },
        { label: 'Job Functions', value: 'jobFunctions' },
        { label: 'World Regions', value: 'regions' },
        { label: 'Countries', value: 'countries' },
        { label: 'States', value: 'states' },
        { label: 'SIC Codes', value: 'sic' },
        { label: 'ISIC Codes', value: 'isic' },
        { label: 'NAICS Codes', value: 'naics' },
        { label: 'Skills', value: 'skills' },
        { label: 'Company Types', value: 'companyTypes' },
        { label: 'Seniority', value: 'seniority' },
      ] },
    }),
    search: Property.ShortText({ displayName: 'Search', description: 'Optional search term for technologiesSearch.', required: false }),
    lastReturnedKey: Property.ShortText({ displayName: 'Last Returned Key', required: false }),
    indexSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { filter, search, lastReturnedKey, indexSize } = context.propsValue as unknown as {
      filter: string
      search?: string
      lastReturnedKey?: string
      indexSize?: number
    }
    const query = filter === 'technologiesSearch' ? { search, lastReturnedKey, indexSize: indexSize ?? 20 } : {}
    return cognismRequest(token(context), appendQuery(`/filter/${encodeURIComponent(filter)}`, query))
  },
})

const getOptOutByEmailAction = createAction({
  name: 'get_opt_out_by_email',
  displayName: 'Get Opt-Out By Email',
  description: 'Check whether a contact email is present in Cognism opt-out data. A 404 from Cognism means no opt-out match.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as unknown as { email: string }
    return cognismRequest(token(context), `/contact/optOut/email/${encodeURIComponent(email)}`)
  },
})

export const cognism = createPiece({
  displayName: 'Cognism',
  description: 'B2B contact and account search, enrichment, redemption, entitlements, and compliance checks.',
  logoUrl: 'https://weavz.io/integrations/cognism.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Cognism API key generated in Cognism Prospector or Cognism Refresh. API keys expire after six months.',
    required: true,
  }),
  actions: [
    searchContactsAction,
    searchAccountsAction,
    redeemContactsAction,
    redeemAccountsAction,
    enrichContactAction,
    enrichAccountAction,
    getContactEntitlementsAction,
    getAccountEntitlementsAction,
    listFilterValuesAction,
    getOptOutByEmailAction,
  ],
  triggers: [],
})
