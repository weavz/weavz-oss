import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.mycase.com/v1'

async function mycaseRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`MyCase API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCasesAction = createAction({
  name: 'list_cases',
  displayName: 'List Cases',
  description: 'List all cases in your MyCase account',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Closed', value: 'closed' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { status, limit, page } = context.propsValue as unknown as { status?: string; limit?: number; page?: number }
    const params = new URLSearchParams()
    params.set('per_page', String(limit ?? 25))
    params.set('page', String(page ?? 1))
    if (status) params.set('status', status)
    return mycaseRequest(context.auth as unknown as string, `/cases?${params}`)
  },
})

const getCaseAction = createAction({
  name: 'get_case',
  displayName: 'Get Case',
  description: 'Get details of a specific case by ID',
  requireAuth: true,
  props: {
    caseId: Property.ShortText({ displayName: 'Case ID', required: true }),
  },
  async run(context) {
    const { caseId } = context.propsValue as unknown as { caseId: string }
    return mycaseRequest(context.auth as unknown as string, `/cases/${caseId}`)
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List all contacts in your MyCase account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as unknown as { limit?: number; page?: number }
    const params = new URLSearchParams()
    params.set('per_page', String(limit ?? 25))
    params.set('page', String(page ?? 1))
    return mycaseRequest(context.auth as unknown as string, `/contacts?${params}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in MyCase',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
    contactType: Property.StaticDropdown({
      displayName: 'Contact Type',
      required: false,
      options: {
        options: [
          { label: 'Person', value: 'person' },
          { label: 'Company', value: 'company' },
        ],
      },
    }),
  },
  async run(context) {
    const { firstName, lastName, email, phone, companyName, contactType } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; phone?: string; companyName?: string; contactType?: string
    }
    const contactData: Record<string, unknown> = {
      contact: {
        first_name: firstName,
        last_name: lastName,
        ...(email && { email }),
        ...(phone && { phone }),
        ...(companyName && { company_name: companyName }),
        ...(contactType && { type: contactType }),
      },
    }
    return mycaseRequest(context.auth as unknown as string, '/contacts', 'POST', contactData)
  },
})

const newCaseTrigger = createTrigger({
  name: 'new_case',
  displayName: 'New Case',
  description: 'Triggers when a new case is created in MyCase',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 12345,
    name: 'Smith v. Jones',
    status: 'open',
    case_number: 'C-2025-001',
    created_at: '2025-01-15T10:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const since = lastPoll ?? new Date(0).toISOString()
    const params = new URLSearchParams()
    params.set('created_since', since)
    params.set('per_page', '100')
    const cases = await mycaseRequest(context.auth as unknown as string, `/cases?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(cases) ? cases : ((cases as any).cases ?? (cases as any).data ?? [])
    return items.map((c: Record<string, unknown>) => c)
  },
})

export const mycase = createPiece({
  displayName: 'MyCase',
  description: 'Cloud-based legal practice management software for law firms',
  logoUrl: 'https://weavz.io/integrations/mycase.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your MyCase API key',
    required: true,
  }),
  actions: [listCasesAction, getCaseAction, listContactsAction, createContactAction],
  triggers: [newCaseTrigger],
})
