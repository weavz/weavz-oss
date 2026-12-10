import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://nubela.co/proxycurl/api'

async function proxycurlRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Proxycurl API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person Profile',
  description: 'Retrieve a person profile from a LinkedIn URL',
  requireAuth: true,
  props: {
    linkedin_profile_url: Property.ShortText({ displayName: 'LinkedIn Profile URL', description: 'LinkedIn profile URL (e.g. https://linkedin.com/in/username)', required: true }),
    skills: Property.StaticDropdown({
      displayName: 'Skills', description: 'Whether to include skills', required: false,
      options: { options: [{ label: 'Include', value: 'include' }, { label: 'Exclude', value: 'exclude' }] },
    }),
    use_cache: Property.StaticDropdown({
      displayName: 'Use Cache', description: 'Cache strategy', required: false,
      options: { options: [{ label: 'If Present', value: 'if-present' }, { label: 'If Recent', value: 'if-recent' }] },
    }),
  },
  async run(context) {
    const { linkedin_profile_url, skills, use_cache } = context.propsValue as unknown as {
      linkedin_profile_url: string; skills?: string; use_cache?: string
    }
    const params = new URLSearchParams({ url: linkedin_profile_url })
    if (skills) params.set('skills', skills)
    if (use_cache) params.set('use_cache', use_cache)
    return proxycurlRequest(context.auth as unknown as string, `/v2/linkedin?${params}`)
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company Profile',
  description: 'Retrieve a company profile from a LinkedIn URL',
  requireAuth: true,
  props: {
    linkedin_company_url: Property.ShortText({ displayName: 'LinkedIn Company URL', description: 'LinkedIn company URL (e.g. https://linkedin.com/company/example)', required: true }),
    use_cache: Property.StaticDropdown({
      displayName: 'Use Cache', description: 'Cache strategy', required: false,
      options: { options: [{ label: 'If Present', value: 'if-present' }, { label: 'If Recent', value: 'if-recent' }] },
    }),
  },
  async run(context) {
    const { linkedin_company_url, use_cache } = context.propsValue as unknown as {
      linkedin_company_url: string; use_cache?: string
    }
    const params = new URLSearchParams({ url: linkedin_company_url })
    if (use_cache) params.set('use_cache', use_cache)
    return proxycurlRequest(context.auth as unknown as string, `/linkedin/company?${params}`)
  },
})

const searchPeopleAction = createAction({
  name: 'search_people',
  displayName: 'Search People',
  description: 'Search for people profiles on LinkedIn',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', description: 'ISO alpha-2 country code (e.g. US, GB)', required: false }),
    current_company_name: Property.ShortText({ displayName: 'Current Company Name', description: 'Filter by current company name', required: false }),
    current_role_title: Property.ShortText({ displayName: 'Current Role Title', description: 'Filter by current role title', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', description: 'Number of results per page', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { country, current_company_name, current_role_title, page_size } = context.propsValue as unknown as {
      country?: string; current_company_name?: string; current_role_title?: string; page_size?: number
    }
    const params = new URLSearchParams()
    if (country) params.set('country', country)
    if (current_company_name) params.set('current_company_name', current_company_name)
    if (current_role_title) params.set('current_role_title', current_role_title)
    if (page_size) params.set('page_size', String(page_size))
    return proxycurlRequest(context.auth as unknown as string, `/search/person?${params}`)
  },
})

const searchCompaniesAction = createAction({
  name: 'search_companies',
  displayName: 'Search Companies',
  description: 'Search for company profiles on LinkedIn',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', description: 'ISO alpha-2 country code (e.g. US, GB)', required: false }),
    industry: Property.ShortText({ displayName: 'Industry', description: 'Filter by industry', required: false }),
    name: Property.ShortText({ displayName: 'Name', description: 'Filter by company name', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', description: 'Number of results per page', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { country, industry, name, page_size } = context.propsValue as unknown as {
      country?: string; industry?: string; name?: string; page_size?: number
    }
    const params = new URLSearchParams()
    if (country) params.set('country', country)
    if (industry) params.set('industry', industry)
    if (name) params.set('name', name)
    if (page_size) params.set('page_size', String(page_size))
    return proxycurlRequest(context.auth as unknown as string, `/search/company?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Proxycurl API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /v2/linkedin)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return proxycurlRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const proxycurl = createPiece({
  displayName: 'Proxycurl',
  description: 'LinkedIn data API for enriching people and company profiles',
  logoUrl: 'https://weavz.io/integrations/proxycurl.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Proxycurl API key. Find it in your Proxycurl dashboard.',
    required: true,
  }),
  actions: [getPersonAction, getCompanyAction, searchPeopleAction, searchCompaniesAction, customApiCallAction],
  triggers: [],
})
