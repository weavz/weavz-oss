import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Pipedrive — Manage deals, contacts, and sales pipelines
// ============================================================================

// --- Auth ---

const pipedriveAuth = PieceAuth.OAuth2({
  displayName: 'Pipedrive OAuth2',
  required: true,
  authUrl: 'https://oauth.pipedrive.com/oauth/authorize',
  tokenUrl: 'https://oauth.pipedrive.com/oauth/token',
  scope: ['deals:full', 'contacts:full', 'activities:full', 'leads:full', 'organizations:full', 'notes:full'],
})

// --- Helpers ---

function getAuth(context: { auth: unknown }): { token: string; baseUrl: string } {
  const auth = context.auth as { access_token: string; data?: { api_domain?: string } }
  const apiDomain = auth.data?.api_domain || 'https://api.pipedrive.com'
  return { token: auth.access_token, baseUrl: `${apiDomain}/api/v1` }
}

async function pipedriveRequest(baseUrl: string, token: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Weavz/1.0',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (res.status === 204) return { success: true }
  const data = await res.json() as any
  if (!data.success && data.error) throw new Error(`Pipedrive API error: ${data.error}${data.error_info ? ' - ' + data.error_info : ''}`)
  if (!res.ok) throw new Error(`Pipedrive API error (${res.status}): ${JSON.stringify(data)}`)
  return data
}

async function pipedrivePaginatedFetch(baseUrl: string, token: string, path: string, maxItems = 500): Promise<any[]> {
  const LIMIT = 100
  const results: any[] = []
  let start = 0
  while (results.length < maxItems) {
    const sep = path.includes('?') ? '&' : '?'
    const data = await pipedriveRequest(baseUrl, token, `${path}${sep}start=${start}&limit=${LIMIT}`)
    const items = data.data || []
    results.push(...items)
    if (!data.additional_data?.pagination?.more_items_in_collection) break
    start += LIMIT
  }
  return results.slice(0, maxItems)
}

function formatPipedriveTimestamp(isoDate: string): string {
  return isoDate.replace('T', ' ').replace('Z', '').split('.')[0]
}

// --- Shared Dropdowns ---

const personDropdown = Property.Dropdown({
  displayName: 'Person',
  required: false,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const searchValue = ctx?.searchValue
    if (searchValue && searchValue.length >= 2) {
      const data = await pipedriveRequest(baseUrl, token, `/persons/search?term=${encodeURIComponent(searchValue)}&limit=30`)
      const items = data.data?.items || []
      return {
        disabled: false,
        options: items.map((item: any) => ({ label: item.item.name, value: item.item.id })),
      }
    }

    const data = await pipedriveRequest(baseUrl, token, '/persons?limit=30&sort=update_time DESC')
    const persons = data.data || []
    return {
      disabled: false,
      options: persons.map((p: any) => ({ label: p.name, value: p.id })),
    }
  },
} as any)

const dealDropdown = Property.Dropdown({
  displayName: 'Deal',
  required: false,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const searchValue = ctx?.searchValue
    if (searchValue && searchValue.length >= 2) {
      const data = await pipedriveRequest(baseUrl, token, `/deals/search?term=${encodeURIComponent(searchValue)}&limit=30`)
      const items = data.data?.items || []
      return {
        disabled: false,
        options: items.map((item: any) => ({ label: item.item.title, value: item.item.id })),
      }
    }

    const data = await pipedriveRequest(baseUrl, token, '/deals?limit=30&sort=update_time DESC')
    const deals = data.data || []
    return {
      disabled: false,
      options: deals.map((d: any) => ({ label: d.title, value: d.id })),
    }
  },
} as any)

const organizationDropdown = Property.Dropdown({
  displayName: 'Organization',
  required: false,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const searchValue = ctx?.searchValue
    if (searchValue && searchValue.length >= 2) {
      const data = await pipedriveRequest(baseUrl, token, `/organizations/search?term=${encodeURIComponent(searchValue)}&limit=30`)
      const items = data.data?.items || []
      return {
        disabled: false,
        options: items.map((item: any) => ({ label: item.item.name, value: item.item.id })),
      }
    }

    const data = await pipedriveRequest(baseUrl, token, '/organizations?limit=30&sort=update_time DESC')
    const orgs = data.data || []
    return {
      disabled: false,
      options: orgs.map((o: any) => ({ label: o.name, value: o.id })),
    }
  },
} as any)

const pipelineDropdown = Property.Dropdown({
  displayName: 'Pipeline',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const data = await pipedriveRequest(baseUrl, token, '/pipelines')
    const pipelines = data.data || []
    return {
      disabled: false,
      options: pipelines.map((p: any) => ({ label: p.name, value: p.id })),
    }
  },
} as any)

const stageDropdown = Property.Dropdown({
  displayName: 'Stage',
  required: false,
  refreshers: ['pipeline'],
  async options({ auth }: any, ctx: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    const pipelineId = ctx?.input?.pipeline as string
    if (!a?.access_token || !pipelineId) return { disabled: true, placeholder: 'Select pipeline first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const data = await pipedriveRequest(baseUrl, token, `/stages?pipeline_id=${pipelineId}`)
    const stages = data.data || []
    return {
      disabled: false,
      options: stages.map((s: any) => ({ label: s.name, value: s.id })),
    }
  },
} as any)

const userDropdown = Property.Dropdown({
  displayName: 'User',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const data = await pipedriveRequest(baseUrl, token, '/users')
    const users = data.data || []
    return {
      disabled: false,
      options: users.map((u: any) => ({ label: u.name, value: u.id })),
    }
  },
} as any)

const activityTypeDropdown = Property.Dropdown({
  displayName: 'Activity Type',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
    if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
    const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
    const baseUrl = `${apiDomain}/api/v1`
    const token = a.access_token

    const data = await pipedriveRequest(baseUrl, token, '/activityTypes')
    const types = data.data || []
    return {
      disabled: false,
      options: types.map((t: any) => ({ label: t.name, value: t.key_string })),
    }
  },
} as any)

// ============================================================================
// Actions — Deals (3)
// ============================================================================

const createDealAction = createAction({
  name: 'create_deal',
  displayName: 'Create Deal',
  description: 'Create a new deal in Pipedrive',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    value: Property.Number({ displayName: 'Value', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'Currency code, e.g. USD', required: false, defaultValue: 'USD' }),
    pipeline: pipelineDropdown,
    stage: stageDropdown,
    person: personDropdown,
    org: organizationDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { title, value, currency, pipeline, stage, person, org } = context.propsValue as any
    const body: Record<string, unknown> = { title }
    if (value !== undefined && value !== null && value !== '') body.value = value
    if (currency) body.currency = currency
    if (pipeline) body.pipeline_id = pipeline
    if (stage) body.stage_id = stage
    if (person) body.person_id = person
    if (org) body.org_id = org
    return pipedriveRequest(baseUrl, token, '/deals', 'POST', body)
  },
})

const updateDealAction = createAction({
  name: 'update_deal',
  displayName: 'Update Deal',
  description: 'Update an existing deal in Pipedrive',
  requireAuth: true,
  props: {
    deal_id: Property.ShortText({ displayName: 'Deal ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    value: Property.Number({ displayName: 'Value', required: false }),
    stage: stageDropdown,
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Won', value: 'won' },
        { label: 'Lost', value: 'lost' },
        { label: 'Deleted', value: 'deleted' },
      ] },
    }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { deal_id, title, value, stage, status } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (title !== undefined && title !== '') body.title = title
    if (value !== undefined && value !== null && value !== '') body.value = value
    if (stage) body.stage_id = stage
    if (status) body.status = status
    return pipedriveRequest(baseUrl, token, `/deals/${deal_id}`, 'PUT', body)
  },
})

const findDealAction = createAction({
  name: 'find_deal',
  displayName: 'Find Deal',
  description: 'Search for deals by term',
  requireAuth: true,
  props: {
    term: Property.ShortText({ displayName: 'Search Text', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { term } = context.propsValue as any
    const data = await pipedriveRequest(baseUrl, token, `/deals/search?term=${encodeURIComponent(term)}&limit=20`)
    const items = data.data?.items || []
    return items.map((item: any) => item.item)
  },
})

// ============================================================================
// Actions — Persons (3)
// ============================================================================

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a new person (contact) in Pipedrive',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    org: organizationDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { name, email, phone, org } = context.propsValue as any
    const body: Record<string, unknown> = { name }
    if (email) body.email = [{ value: email, primary: true }]
    if (phone) body.phone = [{ value: phone, primary: true }]
    if (org) body.org_id = org
    return pipedriveRequest(baseUrl, token, '/persons', 'POST', body)
  },
})

const updatePersonAction = createAction({
  name: 'update_person',
  displayName: 'Update Person',
  description: 'Update an existing person in Pipedrive',
  requireAuth: true,
  props: {
    person_id: Property.ShortText({ displayName: 'Person ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { person_id, name, email, phone } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (name !== undefined && name !== '') body.name = name
    if (email !== undefined && email !== '') body.email = [{ value: email, primary: true }]
    if (phone !== undefined && phone !== '') body.phone = [{ value: phone, primary: true }]
    return pipedriveRequest(baseUrl, token, `/persons/${person_id}`, 'PUT', body)
  },
})

const findPersonAction = createAction({
  name: 'find_person',
  displayName: 'Find Person',
  description: 'Search for persons by term',
  requireAuth: true,
  props: {
    term: Property.ShortText({ displayName: 'Search Text', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { term } = context.propsValue as any
    const data = await pipedriveRequest(baseUrl, token, `/persons/search?term=${encodeURIComponent(term)}&limit=20`)
    const items = data.data?.items || []
    return items.map((item: any) => item.item)
  },
})

// ============================================================================
// Actions — Organizations (3)
// ============================================================================

const createOrganizationAction = createAction({
  name: 'create_organization',
  displayName: 'Create Organization',
  description: 'Create a new organization in Pipedrive',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { name, address } = context.propsValue as any
    const body: Record<string, unknown> = { name }
    if (address) body.address = address
    return pipedriveRequest(baseUrl, token, '/organizations', 'POST', body)
  },
})

const updateOrganizationAction = createAction({
  name: 'update_organization',
  displayName: 'Update Organization',
  description: 'Update an existing organization in Pipedrive',
  requireAuth: true,
  props: {
    org_id: Property.ShortText({ displayName: 'Organization ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { org_id, name, address } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (name !== undefined && name !== '') body.name = name
    if (address !== undefined && address !== '') body.address = address
    return pipedriveRequest(baseUrl, token, `/organizations/${org_id}`, 'PUT', body)
  },
})

const findOrganizationAction = createAction({
  name: 'find_organization',
  displayName: 'Find Organization',
  description: 'Search for organizations by term',
  requireAuth: true,
  props: {
    term: Property.ShortText({ displayName: 'Search Text', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { term } = context.propsValue as any
    const data = await pipedriveRequest(baseUrl, token, `/organizations/search?term=${encodeURIComponent(term)}&limit=20`)
    const items = data.data?.items || []
    return items.map((item: any) => item.item)
  },
})

// ============================================================================
// Actions — Activities (3)
// ============================================================================

const createActivityAction = createAction({
  name: 'create_activity',
  displayName: 'Create Activity',
  description: 'Create a new activity in Pipedrive',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    type: activityTypeDropdown,
    due_date: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD', required: false }),
    deal_id: Property.ShortText({ displayName: 'Deal ID', required: false }),
    person_id: Property.ShortText({ displayName: 'Person ID', required: false }),
    org_id: Property.ShortText({ displayName: 'Organization ID', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { subject, type, due_date, deal_id, person_id, org_id, note } = context.propsValue as any
    const body: Record<string, unknown> = { subject, type }
    if (due_date) body.due_date = due_date
    if (deal_id) body.deal_id = deal_id
    if (person_id) body.person_id = person_id
    if (org_id) body.org_id = org_id
    if (note) body.note = note
    return pipedriveRequest(baseUrl, token, '/activities', 'POST', body)
  },
})

const updateActivityAction = createAction({
  name: 'update_activity',
  displayName: 'Update Activity',
  description: 'Update an existing activity in Pipedrive',
  requireAuth: true,
  props: {
    activity_id: Property.ShortText({ displayName: 'Activity ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    type: Property.ShortText({ displayName: 'Activity Type', required: false }),
    due_date: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD', required: false }),
    done: Property.Checkbox({ displayName: 'Done', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { activity_id, subject, type, due_date, done } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (subject !== undefined && subject !== '') body.subject = subject
    if (type !== undefined && type !== '') body.type = type
    if (due_date !== undefined && due_date !== '') body.due_date = due_date
    if (done !== undefined && done !== null) body.done = done ? 1 : 0
    return pipedriveRequest(baseUrl, token, `/activities/${activity_id}`, 'PUT', body)
  },
})

const findActivityAction = createAction({
  name: 'find_activity',
  displayName: 'Find Activities',
  description: 'List activities with optional filters',
  requireAuth: true,
  props: {
    type: Property.Dropdown({
      displayName: 'Activity Type',
      required: false,
      refreshers: [],
      async options({ auth }: any) {
        const a = auth as { access_token: string; data?: { api_domain?: string } } | undefined
        if (!a?.access_token) return { disabled: true, placeholder: 'Connect Pipedrive first', options: [] }
        const apiDomain = a.data?.api_domain || 'https://api.pipedrive.com'
        const baseUrl = `${apiDomain}/api/v1`
        const token = a.access_token
        const data = await pipedriveRequest(baseUrl, token, '/activityTypes')
        const types = data.data || []
        return {
          disabled: false,
          options: types.map((t: any) => ({ label: t.name, value: t.key_string })),
        }
      },
    } as any),
    done: Property.StaticDropdown({
      displayName: 'Done',
      required: false,
      options: { options: [
        { label: 'All', value: '' },
        { label: 'Done', value: '1' },
        { label: 'Not done', value: '0' },
      ] },
    }),
    user_id: userDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { type, done, user_id } = context.propsValue as any
    const params: string[] = ['limit=50']
    if (type) params.push(`type=${encodeURIComponent(type)}`)
    if (done !== undefined && done !== null && done !== '') params.push(`done=${done}`)
    if (user_id) params.push(`user_id=${user_id}`)
    const query = params.join('&')
    const data = await pipedriveRequest(baseUrl, token, `/activities?${query}`)
    return data.data || []
  },
})

// ============================================================================
// Actions — Notes (3)
// ============================================================================

const createNoteAction = createAction({
  name: 'create_note',
  displayName: 'Create Note',
  description: 'Create a new note in Pipedrive',
  requireAuth: true,
  props: {
    content: Property.LongText({ displayName: 'Content', required: true }),
    deal_id: Property.ShortText({ displayName: 'Deal ID', required: false }),
    person_id: Property.ShortText({ displayName: 'Person ID', required: false }),
    org_id: Property.ShortText({ displayName: 'Organization ID', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { content, deal_id, person_id, org_id } = context.propsValue as any
    const body: Record<string, unknown> = { content }
    if (deal_id) body.deal_id = deal_id
    if (person_id) body.person_id = person_id
    if (org_id) body.org_id = org_id
    return pipedriveRequest(baseUrl, token, '/notes', 'POST', body)
  },
})

const getNoteAction = createAction({
  name: 'get_note',
  displayName: 'Get Note',
  description: 'Get a specific note by ID',
  requireAuth: true,
  props: {
    note_id: Property.ShortText({ displayName: 'Note ID', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { note_id } = context.propsValue as any
    return pipedriveRequest(baseUrl, token, `/notes/${note_id}`)
  },
})

const findNotesAction = createAction({
  name: 'find_notes',
  displayName: 'Find Notes',
  description: 'Find notes by deal, person, or organization',
  requireAuth: true,
  props: {
    deal_id: Property.ShortText({ displayName: 'Deal ID', required: false }),
    person_id: Property.ShortText({ displayName: 'Person ID', required: false }),
    org_id: Property.ShortText({ displayName: 'Organization ID', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { deal_id, person_id, org_id } = context.propsValue as any
    const params: string[] = []
    if (deal_id) params.push(`deal_id=${deal_id}`)
    if (person_id) params.push(`person_id=${person_id}`)
    if (org_id) params.push(`org_id=${org_id}`)
    const query = params.length > 0 ? `?${params.join('&')}` : ''
    const data = await pipedriveRequest(baseUrl, token, `/notes${query}`)
    return data.data || []
  },
})

// ============================================================================
// Actions — Leads (2)
// ============================================================================

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a new lead in Pipedrive',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    person_id: Property.ShortText({ displayName: 'Person ID', required: false }),
    org_id: Property.ShortText({ displayName: 'Organization ID', required: false }),
    value: Property.Json({ displayName: 'Value', description: 'e.g. {"amount": 1000, "currency": "USD"}', required: false }),
    expected_close_date: Property.ShortText({ displayName: 'Expected Close Date', description: 'YYYY-MM-DD', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { title, person_id, org_id, value, expected_close_date } = context.propsValue as any
    const body: Record<string, unknown> = { title }
    if (person_id) body.person_id = Number(person_id)
    if (org_id) body.organization_id = Number(org_id)
    if (value) {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value
      body.value = parsed
    }
    if (expected_close_date) body.expected_close_date = expected_close_date
    return pipedriveRequest(baseUrl, token, '/leads', 'POST', body)
  },
})

const updateLeadAction = createAction({
  name: 'update_lead',
  displayName: 'Update Lead',
  description: 'Update an existing lead in Pipedrive',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    value: Property.Json({ displayName: 'Value', description: 'e.g. {"amount": 1000, "currency": "USD"}', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { lead_id, title, value } = context.propsValue as any
    const body: Record<string, unknown> = {}
    if (title !== undefined && title !== '') body.title = title
    if (value) {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value
      body.value = parsed
    }
    return pipedriveRequest(baseUrl, token, `/leads/${lead_id}`, 'PATCH', body)
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Pipedrive API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'API Path', description: 'API path relative to /api/v1, e.g. /deals/123', required: true }),
    body: Property.Json({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params && typeof query_params === 'object' && Object.keys(query_params).length > 0) {
      const params = new URLSearchParams(query_params)
      fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      parsedBody = typeof body === 'string' ? JSON.parse(body) : body
    }
    return pipedriveRequest(baseUrl, token, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (5 — polling via recents API)
// ============================================================================

const newDealTrigger = createTrigger({
  name: 'new_deal',
  displayName: 'New Deal',
  description: 'Triggers when a new deal is created in Pipedrive',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const sinceTimestamp = formatPipedriveTimestamp(lastPoll)

    const data = await pipedriveRequest(baseUrl, token, `/recents?items=deal&since_timestamp=${encodeURIComponent(sinceTimestamp)}&limit=50`)
    await context.store.put('lastPoll', new Date().toISOString())

    const items = data.data || []
    return items.filter((item: any) => item.data && item.update_type === 'add').map((item: any) => item.data)
  },
})

const updatedDealTrigger = createTrigger({
  name: 'updated_deal',
  displayName: 'Updated Deal',
  description: 'Triggers when a deal is created or updated in Pipedrive',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const sinceTimestamp = formatPipedriveTimestamp(lastPoll)

    const data = await pipedriveRequest(baseUrl, token, `/recents?items=deal&since_timestamp=${encodeURIComponent(sinceTimestamp)}&limit=50`)
    await context.store.put('lastPoll', new Date().toISOString())

    const items = data.data || []
    return items.filter((item: any) => item.data).map((item: any) => item.data)
  },
})

const newPersonTrigger = createTrigger({
  name: 'new_person',
  displayName: 'New Person',
  description: 'Triggers when a new person is created in Pipedrive',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const sinceTimestamp = formatPipedriveTimestamp(lastPoll)

    const data = await pipedriveRequest(baseUrl, token, `/recents?items=person&since_timestamp=${encodeURIComponent(sinceTimestamp)}&limit=50`)
    await context.store.put('lastPoll', new Date().toISOString())

    const items = data.data || []
    return items.filter((item: any) => item.data && item.update_type === 'add').map((item: any) => item.data)
  },
})

const newActivityTrigger = createTrigger({
  name: 'new_activity',
  displayName: 'New Activity',
  description: 'Triggers when a new activity is created in Pipedrive',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const sinceTimestamp = formatPipedriveTimestamp(lastPoll)

    const data = await pipedriveRequest(baseUrl, token, `/recents?items=activity&since_timestamp=${encodeURIComponent(sinceTimestamp)}&limit=50`)
    await context.store.put('lastPoll', new Date().toISOString())

    const items = data.data || []
    return items.filter((item: any) => item.data && item.update_type === 'add').map((item: any) => item.data)
  },
})

const newOrganizationTrigger = createTrigger({
  name: 'new_organization',
  displayName: 'New Organization',
  description: 'Triggers when a new organization is created in Pipedrive',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const sinceTimestamp = formatPipedriveTimestamp(lastPoll)

    const data = await pipedriveRequest(baseUrl, token, `/recents?items=organization&since_timestamp=${encodeURIComponent(sinceTimestamp)}&limit=50`)
    await context.store.put('lastPoll', new Date().toISOString())

    const items = data.data || []
    return items.filter((item: any) => item.data && item.update_type === 'add').map((item: any) => item.data)
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const pipedrive = createPiece({
  displayName: 'Pipedrive',
  description: 'Manage deals, contacts, and sales pipelines with Pipedrive',
  logoUrl: 'https://weavz.io/integrations/pipedrive.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: pipedriveAuth,
  actions: [
    createDealAction,
    updateDealAction,
    findDealAction,
    createPersonAction,
    updatePersonAction,
    findPersonAction,
    createOrganizationAction,
    updateOrganizationAction,
    findOrganizationAction,
    createActivityAction,
    updateActivityAction,
    findActivityAction,
    createNoteAction,
    getNoteAction,
    findNotesAction,
    createLeadAction,
    updateLeadAction,
    customApiCallAction,
  ],
  triggers: [
    newDealTrigger,
    updatedDealTrigger,
    newPersonTrigger,
    newActivityTrigger,
    newOrganizationTrigger,
  ],
})
