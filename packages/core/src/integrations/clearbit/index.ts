import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function clearbitRequest(token: string, url: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Clearbit API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const enrichPersonAction = createAction({
  name: 'enrich_person',
  displayName: 'Enrich Person',
  description: 'Look up a person by email address and return enriched profile data',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The email address to look up', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as unknown as { email: string }
    const params = new URLSearchParams({ email })
    return clearbitRequest(context.auth as unknown as string, `https://person.clearbit.com/v2/people/find?${params}`)
  },
})

const enrichCompanyAction = createAction({
  name: 'enrich_company',
  displayName: 'Enrich Company',
  description: 'Look up a company by domain and return enriched company data',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'The company domain to look up (e.g. stripe.com)', required: true }),
  },
  async run(context) {
    const { domain } = context.propsValue as unknown as { domain: string }
    const params = new URLSearchParams({ domain })
    return clearbitRequest(context.auth as unknown as string, `https://company.clearbit.com/v2/companies/find?${params}`)
  },
})

const findEmailAction = createAction({
  name: 'find_email',
  displayName: 'Find Email',
  description: 'Search for contacts at a company by domain, name, role, or title',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'The company domain to search (e.g. stripe.com)', required: true }),
    name: Property.ShortText({ displayName: 'Name', description: 'Filter by person name', required: false }),
    role: Property.ShortText({ displayName: 'Role', description: 'Filter by role (e.g. marketing, engineering)', required: false }),
    title: Property.ShortText({ displayName: 'Title', description: 'Filter by title (e.g. CEO, VP)', required: false }),
  },
  async run(context) {
    const { domain, name, role, title } = context.propsValue as unknown as {
      domain: string; name?: string; role?: string; title?: string
    }
    const params = new URLSearchParams({ domain })
    if (name) params.set('name', name)
    if (role) params.set('role', role)
    if (title) params.set('title', title)
    return clearbitRequest(context.auth as unknown as string, `https://prospector.clearbit.com/v1/people/search?${params}`)
  },
})

const revealVisitorAction = createAction({
  name: 'reveal_visitor',
  displayName: 'Reveal Visitor',
  description: 'Identify a company from an IP address',
  requireAuth: true,
  props: {
    ip: Property.ShortText({ displayName: 'IP Address', description: 'The IP address to look up', required: true }),
  },
  async run(context) {
    const { ip } = context.propsValue as unknown as { ip: string }
    const params = new URLSearchParams({ ip })
    return clearbitRequest(context.auth as unknown as string, `https://reveal.clearbit.com/v1/companies/find?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Clearbit API call',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Full URL', description: 'Complete API URL (e.g. https://person.clearbit.com/v2/people/find?email=...)', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, body } = context.propsValue as unknown as { url: string; method: string; body?: Record<string, unknown> }
    return clearbitRequest(context.auth as unknown as string, url, method, body ?? undefined)
  },
})

export const clearbit = createPiece({
  displayName: 'Clearbit',
  description: 'Business intelligence and data enrichment APIs',
  logoUrl: 'https://weavz.io/integrations/clearbit.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Clearbit API key. Find it in your Clearbit dashboard under API.',
    required: true,
  }),
  actions: [enrichPersonAction, enrichCompanyAction, findEmailAction, revealVisitorAction, customApiCallAction],
  triggers: [],
})
