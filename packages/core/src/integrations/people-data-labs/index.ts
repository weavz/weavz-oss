import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function pdlRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>, queryParams?: Record<string, string>) {
  const params = queryParams ? '?' + new URLSearchParams(queryParams).toString() : ''
  const response = await fetch(`https://api.peopledatalabs.com/v5${path}${params}`, {
    method,
    headers: {
      'X-Api-Key': token,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`PDL error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const enrichPersonAction = createAction({
  name: 'enrich_person',
  displayName: 'Enrich Person',
  description: 'Enrich a person record using email, LinkedIn URL, phone, name, or company. Provide at least one identifier.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Email address', required: false }),
    linkedin_url: Property.ShortText({ displayName: 'LinkedIn URL', description: 'LinkedIn profile URL', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'Phone number', required: false }),
    name: Property.ShortText({ displayName: 'Name', description: 'Full name', required: false }),
    company: Property.ShortText({ displayName: 'Company', description: 'Company name', required: false }),
  },
  async run(context) {
    const { email, linkedin_url, phone, name, company } = context.propsValue as unknown as {
      email?: string; linkedin_url?: string; phone?: string; name?: string; company?: string
    }
    const queryParams: Record<string, string> = {}
    if (email) queryParams.email = email
    if (linkedin_url) queryParams.profile = linkedin_url
    if (phone) queryParams.phone = phone
    if (name) queryParams.name = name
    if (company) queryParams.company = company
    return pdlRequest(context.auth as unknown as string, '/person/enrich', 'GET', undefined, queryParams)
  },
})

const enrichCompanyAction = createAction({
  name: 'enrich_company',
  displayName: 'Enrich Company',
  description: 'Enrich a company record using name, website, or LinkedIn URL. Provide at least one identifier.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Company Name', description: 'The company name', required: false }),
    website: Property.ShortText({ displayName: 'Website', description: 'The company website (e.g. stripe.com)', required: false }),
    linkedin_url: Property.ShortText({ displayName: 'LinkedIn URL', description: 'LinkedIn company URL', required: false }),
  },
  async run(context) {
    const { name, website, linkedin_url } = context.propsValue as unknown as {
      name?: string; website?: string; linkedin_url?: string
    }
    const queryParams: Record<string, string> = {}
    if (name) queryParams.name = name
    if (website) queryParams.website = website
    if (linkedin_url) queryParams.profile = linkedin_url
    return pdlRequest(context.auth as unknown as string, '/company/enrich', 'GET', undefined, queryParams)
  },
})

const searchPeopleAction = createAction({
  name: 'search_people',
  displayName: 'Search People',
  description: 'Search for people using Elasticsearch DSL queries',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query', description: 'Elasticsearch DSL query object', required: true }),
    size: Property.Number({ displayName: 'Size', description: 'Number of results to return', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { query, size } = context.propsValue as unknown as { query: Record<string, unknown>; size?: number }
    const body: Record<string, unknown> = { query }
    if (size !== undefined) body.size = size
    return pdlRequest(context.auth as unknown as string, '/person/search', 'POST', body)
  },
})

const searchCompaniesAction = createAction({
  name: 'search_companies',
  displayName: 'Search Companies',
  description: 'Search for companies using Elasticsearch DSL queries',
  requireAuth: true,
  props: {
    query: Property.Json({ displayName: 'Query', description: 'Elasticsearch DSL query object', required: true }),
    size: Property.Number({ displayName: 'Size', description: 'Number of results to return', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { query, size } = context.propsValue as unknown as { query: Record<string, unknown>; size?: number }
    const body: Record<string, unknown> = { query }
    if (size !== undefined) body.size = size
    return pdlRequest(context.auth as unknown as string, '/company/search', 'POST', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the People Data Labs API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /person/enrich)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return pdlRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const peopleDataLabs = createPiece({
  displayName: 'People Data Labs',
  description: 'People and company data enrichment and search API',
  logoUrl: 'https://weavz.io/integrations/people-data-labs.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your People Data Labs API key. Find it in your PDL dashboard.',
    required: true,
  }),
  actions: [enrichPersonAction, enrichCompanyAction, searchPeopleAction, searchCompaniesAction, customApiCallAction],
  triggers: [],
})
