import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.hunter.io/v2'

async function hunterRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}api_key=${encodeURIComponent(apiKey)}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Hunter.io API error (${response.status}): ${error}`)
  }
  return response.json()
}

const findEmailAction = createAction({
  name: 'find_email',
  displayName: 'Find Email',
  description: 'Find the professional email address of a person given their name and company domain',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'The company domain (e.g. stripe.com)', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', description: "The person's first name", required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', description: "The person's last name", required: true }),
    company: Property.ShortText({ displayName: 'Company', description: 'The company name (optional, used to improve accuracy)', required: false }),
  },
  async run(context) {
    const { domain, firstName, lastName, company } = context.propsValue as unknown as {
      domain: string; firstName: string; lastName: string; company?: string
    }
    const params = new URLSearchParams({ domain, first_name: firstName, last_name: lastName })
    if (company) params.set('company', company)
    return hunterRequest(context.auth as unknown as string, `/email-finder?${params}`)
  },
})

const verifyEmailAction = createAction({
  name: 'verify_email',
  displayName: 'Verify Email',
  description: 'Verify the deliverability of an email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The email address to verify', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as unknown as { email: string }
    return hunterRequest(context.auth as unknown as string, `/email-verifier?email=${encodeURIComponent(email)}`)
  },
})

const domainSearchAction = createAction({
  name: 'domain_search',
  displayName: 'Domain Search',
  description: 'Find all email addresses associated with a domain',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'The company domain to search (e.g. stripe.com)', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results to return (max 100)', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of results to skip for pagination', required: false, defaultValue: 0 }),
    type: Property.StaticDropdown({
      displayName: 'Type', description: 'Filter by email type', required: false,
      options: { options: [{ label: 'All', value: '' }, { label: 'Personal', value: 'personal' }, { label: 'Generic', value: 'generic' }] },
    }),
    seniority: Property.ShortText({ displayName: 'Seniority', description: 'Filter by seniority level (e.g. junior, senior, executive)', required: false }),
    department: Property.ShortText({ displayName: 'Department', description: 'Filter by department (e.g. sales, marketing, engineering)', required: false }),
  },
  async run(context) {
    const { domain, limit, offset, type, seniority, department } = context.propsValue as unknown as {
      domain: string; limit?: number; offset?: number; type?: string; seniority?: string; department?: string
    }
    const params = new URLSearchParams({ domain })
    if (limit !== undefined) params.set('limit', String(limit))
    if (offset !== undefined) params.set('offset', String(offset))
    if (type) params.set('type', type)
    if (seniority) params.set('seniority', seniority)
    if (department) params.set('department', department)
    return hunterRequest(context.auth as unknown as string, `/domain-search?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Hunter.io API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /domain-search)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return hunterRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const hunterIo = createPiece({
  displayName: 'Hunter.io',
  description: 'Email finding and verification platform for sales and outreach',
  logoUrl: 'https://weavz.io/integrations/hunter-io.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Hunter.io API key. Find it in your Hunter account under API.',
    required: true,
  }),
  actions: [findEmailAction, verifyEmailAction, domainSearchAction, customApiCallAction],
  triggers: [],
})
