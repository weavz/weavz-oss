import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.apollo.io/api/v1'

type ApolloMethod = 'GET' | 'POST' | 'PUT' | 'PATCH'

async function apolloRequest(apiKey: string, path: string, method: ApolloMethod = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Apollo API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function compactBody(input: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    body[key] = value
  }
  return body
}

const searchPeopleAction = createAction({
  name: 'search_people',
  displayName: 'Search People',
  description: 'Find net-new people in Apollo by title, seniority, company domain, location, or keywords. Requires a master API key.',
  requireAuth: true,
  props: {
    q_keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    person_titles: Property.Array({ displayName: 'Person Titles', description: 'Job titles such as VP Sales or RevOps Manager.', required: false }),
    person_seniorities: Property.Array({ displayName: 'Seniorities', description: 'Examples: owner, founder, c_suite, vp, head, director, manager, senior, entry, intern.', required: false }),
    person_locations: Property.Array({ displayName: 'Person Locations', required: false }),
    organization_locations: Property.Array({ displayName: 'Organization Locations', required: false }),
    organization_domains: Property.Array({ displayName: 'Organization Domains', description: 'Company domains without www or @.', required: false }),
    organization_ids: Property.Array({ displayName: 'Organization IDs', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Apollo supports up to 100 results per page.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      q_keywords?: string
      person_titles?: string[]
      person_seniorities?: string[]
      person_locations?: string[]
      organization_locations?: string[]
      organization_domains?: string[]
      organization_ids?: string[]
      page?: number
      per_page?: number
    }

    return apolloRequest(secretTextValue(context.auth, 'Apollo API key'), '/mixed_people/api_search', 'POST', compactBody({
      q_keywords: props.q_keywords,
      person_titles: props.person_titles,
      person_seniorities: props.person_seniorities,
      person_locations: props.person_locations,
      organization_locations: props.organization_locations,
      q_organization_domains_list: props.organization_domains,
      organization_ids: props.organization_ids,
      page: props.page ?? 1,
      per_page: Math.min(props.per_page ?? 25, 100),
    }))
  },
})

const enrichPersonAction = createAction({
  name: 'enrich_person',
  displayName: 'Enrich Person',
  description: 'Enrich one person using email, name, domain, organization, or LinkedIn URL.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    name: Property.ShortText({ displayName: 'Full Name', required: false }),
    domain: Property.ShortText({ displayName: 'Company Domain', required: false }),
    organization_name: Property.ShortText({ displayName: 'Organization Name', required: false }),
    linkedin_url: Property.ShortText({ displayName: 'LinkedIn URL', required: false }),
    reveal_personal_emails: Property.Checkbox({ displayName: 'Reveal Personal Emails', required: false, defaultValue: false }),
    reveal_phone_number: Property.Checkbox({ displayName: 'Reveal Phone Number', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as Record<string, unknown>
    return apolloRequest(secretTextValue(context.auth, 'Apollo API key'), '/people/match', 'POST', compactBody(props))
  },
})

const searchOrganizationsAction = createAction({
  name: 'search_organizations',
  displayName: 'Search Organizations',
  description: 'Search companies in Apollo by domain, headcount, location, technologies, or keywords.',
  requireAuth: true,
  props: {
    q_keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    organization_domains: Property.Array({ displayName: 'Organization Domains', description: 'Company domains without www or @.', required: false }),
    organization_locations: Property.Array({ displayName: 'Organization Locations', required: false }),
    employee_ranges: Property.Array({ displayName: 'Employee Ranges', description: 'Ranges such as 1,10 or 250,500.', required: false }),
    technology_uids: Property.Array({ displayName: 'Technology UIDs', description: 'Technology identifiers such as salesforce or google_analytics.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', description: 'Apollo supports up to 100 results per page.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      q_keywords?: string
      organization_domains?: string[]
      organization_locations?: string[]
      employee_ranges?: string[]
      technology_uids?: string[]
      page?: number
      per_page?: number
    }
    return apolloRequest(secretTextValue(context.auth, 'Apollo API key'), '/mixed_companies/search', 'POST', compactBody({
      q_keywords: props.q_keywords,
      q_organization_domains_list: props.organization_domains,
      organization_locations: props.organization_locations,
      organization_num_employees_ranges: props.employee_ranges,
      currently_using_any_of_technology_uids: props.technology_uids,
      page: props.page ?? 1,
      per_page: Math.min(props.per_page ?? 25, 100),
    }))
  },
})

const enrichOrganizationAction = createAction({
  name: 'enrich_organization',
  displayName: 'Enrich Organization',
  description: 'Retrieve complete Apollo organization details by domain or organization ID. Requires a master API key.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    organization_id: Property.ShortText({ displayName: 'Organization ID', required: false }),
  },
  async run(context) {
    const { domain, organization_id } = context.propsValue as unknown as { domain?: string; organization_id?: string }
    return apolloRequest(secretTextValue(context.auth, 'Apollo API key'), '/organizations/enrich', 'POST', compactBody({ domain, organization_id }))
  },
})

const searchContactsAction = createAction({
  name: 'search_contacts',
  displayName: 'Search Contacts',
  description: 'Search contacts already saved in your Apollo team database.',
  requireAuth: true,
  props: {
    q_keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    contact_stage_ids: Property.Array({ displayName: 'Contact Stage IDs', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      q_keywords?: string
      contact_stage_ids?: string[]
      page?: number
      per_page?: number
    }
    return apolloRequest(secretTextValue(context.auth, 'Apollo API key'), '/contacts/search', 'POST', compactBody({
      q_keywords: props.q_keywords,
      contact_stage_ids: props.contact_stage_ids,
      page: props.page ?? 1,
      per_page: Math.min(props.per_page ?? 25, 100),
    }))
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a contact in your Apollo team database. Dedupe is enabled by default.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    organization_name: Property.ShortText({ displayName: 'Organization Name', required: false }),
    account_id: Property.ShortText({ displayName: 'Account ID', required: false }),
    run_dedupe: Property.Checkbox({ displayName: 'Run Dedupe', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as Record<string, unknown>
    return apolloRequest(secretTextValue(context.auth, 'Apollo API key'), '/contacts', 'POST', compactBody(props))
  },
})

export const apollo = createPiece({
  displayName: 'Apollo',
  description: 'Sales intelligence, lead search, enrichment, and Apollo CRM contact workflows',
  logoUrl: 'https://weavz.io/integrations/apollo.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Apollo API key from Settings > Integrations > API Keys. Some actions require a master API key.',
    required: true,
  }),
  actions: [
    searchPeopleAction,
    enrichPersonAction,
    searchOrganizationsAction,
    enrichOrganizationAction,
    searchContactsAction,
    createContactAction,
  ],
  triggers: [],
})
