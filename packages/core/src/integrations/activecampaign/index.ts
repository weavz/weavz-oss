import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// ActiveCampaign — Marketing, sales, and customer engagement automation
// ============================================================================

// --- Auth ---

const activecampaignAuth = PieceAuth.CustomAuth({
  displayName: 'ActiveCampaign Authentication',
  required: true,
  props: {
    apiUrl: Property.ShortText({
      displayName: 'API URL',
      description: 'Your ActiveCampaign API URL, e.g. https://youraccount.api-us1.com',
      required: true,
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Your ActiveCampaign API key',
      required: true,
    }),
  },
})

// --- Helpers ---

function getAuth(context: { auth: unknown }): { apiUrl: string; apiKey: string; baseUrl: string } {
  const auth = context.auth as { apiUrl: string; apiKey: string }
  return { ...auth, baseUrl: `${auth.apiUrl.replace(/\/$/, '')}/api/3` }
}

async function acRequest(baseUrl: string, apiKey: string, path: string, method = 'GET', body?: unknown): Promise<any> {
  const url = `${baseUrl}${path}`
  const res = await fetch(url, {
    method,
    headers: { 'Api-Token': apiKey, 'Content-Type': 'application/json', 'User-Agent': 'Weavz/1.0' },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (res.status === 204) return { success: true }
  const data = await res.json()
  if (!res.ok) throw new Error(`ActiveCampaign API error (${res.status}): ${JSON.stringify(data)}`)
  return data
}

async function acPaginatedFetch(baseUrl: string, apiKey: string, path: string, dataKey: string, maxItems = 200): Promise<any[]> {
  const LIMIT = 100
  const results: any[] = []
  let offset = 0
  while (results.length < maxItems) {
    const sep = path.includes('?') ? '&' : '?'
    const data = await acRequest(baseUrl, apiKey, `${path}${sep}limit=${LIMIT}&offset=${offset}`)
    const items = data[dataKey] || []
    results.push(...items)
    if (items.length < LIMIT) break
    offset += LIMIT
  }
  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const listDropdown = Property.Dropdown({
  displayName: 'List',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { apiUrl: string; apiKey: string }
    if (!a?.apiUrl || !a?.apiKey) return { disabled: true, placeholder: 'Connect ActiveCampaign first', options: [] }
    const baseUrl = `${a.apiUrl.replace(/\/$/, '')}/api/3`
    const data = await acRequest(baseUrl, a.apiKey, '/lists?limit=100')
    const lists = data.lists || []
    return {
      disabled: false,
      options: lists.map((list: any) => ({ label: list.name, value: list.id })),
    }
  },
} as any)

const tagDropdown = Property.Dropdown({
  displayName: 'Tag',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { apiUrl: string; apiKey: string }
    if (!a?.apiUrl || !a?.apiKey) return { disabled: true, placeholder: 'Connect ActiveCampaign first', options: [] }
    const baseUrl = `${a.apiUrl.replace(/\/$/, '')}/api/3`
    const data = await acRequest(baseUrl, a.apiKey, '/tags?limit=100')
    const tags = data.tags || []
    return {
      disabled: false,
      options: tags.map((tag: any) => ({ label: tag.tag, value: tag.id })),
    }
  },
} as any)

const accountDropdown = Property.Dropdown({
  displayName: 'Account',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { apiUrl: string; apiKey: string }
    if (!a?.apiUrl || !a?.apiKey) return { disabled: true, placeholder: 'Connect ActiveCampaign first', options: [] }
    const baseUrl = `${a.apiUrl.replace(/\/$/, '')}/api/3`
    const data = await acRequest(baseUrl, a.apiKey, '/accounts?limit=100')
    const accounts = data.accounts || []
    return {
      disabled: false,
      options: accounts.map((account: any) => ({ label: account.name, value: account.id })),
    }
  },
} as any)

// ============================================================================
// Actions (8)
// ============================================================================

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in ActiveCampaign',
  requireAuth: true,
  props: {
    email: Property.ShortText({
      displayName: 'Email',
      description: 'Contact email address',
      required: true,
    }),
    firstName: Property.ShortText({
      displayName: 'First Name',
      description: 'Contact first name',
      required: false,
    }),
    lastName: Property.ShortText({
      displayName: 'Last Name',
      description: 'Contact last name',
      required: false,
    }),
    phone: Property.ShortText({
      displayName: 'Phone',
      description: 'Contact phone number',
      required: false,
    }),
    fieldValues: Property.Json({
      displayName: 'Custom Field Values',
      description: 'Custom field values as JSON array, e.g. [{"field": "1", "value": "custom value"}]',
      required: false,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { email, firstName, lastName, phone, fieldValues } = context.propsValue as any
    const contact: Record<string, any> = { email }
    if (firstName) contact.firstName = firstName
    if (lastName) contact.lastName = lastName
    if (phone) contact.phone = phone
    if (fieldValues) contact.fieldValues = fieldValues
    return acRequest(baseUrl, apiKey, '/contacts', 'POST', { contact })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update an existing contact in ActiveCampaign',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({
      displayName: 'Contact ID',
      description: 'Contact ID',
      required: true,
    }),
    email: Property.ShortText({
      displayName: 'Email',
      description: 'Contact email address',
      required: false,
    }),
    firstName: Property.ShortText({
      displayName: 'First Name',
      description: 'Contact first name',
      required: false,
    }),
    lastName: Property.ShortText({
      displayName: 'Last Name',
      description: 'Contact last name',
      required: false,
    }),
    phone: Property.ShortText({
      displayName: 'Phone',
      description: 'Contact phone number',
      required: false,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { contact_id, email, firstName, lastName, phone } = context.propsValue as any
    const contact: Record<string, any> = {}
    if (email) contact.email = email
    if (firstName) contact.firstName = firstName
    if (lastName) contact.lastName = lastName
    if (phone) contact.phone = phone
    return acRequest(baseUrl, apiKey, `/contacts/${contact_id}`, 'PUT', { contact })
  },
})

const findContactAction = createAction({
  name: 'find_contact',
  displayName: 'Find Contact',
  description: 'Find a contact by email address',
  requireAuth: true,
  props: {
    email: Property.ShortText({
      displayName: 'Email',
      description: 'Email address to search for',
      required: true,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { email } = context.propsValue as any
    const data = await acRequest(baseUrl, apiKey, `/contacts?search=${encodeURIComponent(email)}`)
    return data.contacts
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List or search ActiveCampaign contacts with pagination filters.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Exact email filter.', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search term for contacts.', required: false }),
    listId: Property.ShortText({ displayName: 'List ID', description: 'Filter by list ID.', required: false }),
    tagId: Property.ShortText({ displayName: 'Tag ID', description: 'Filter by tag ID.', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional ActiveCampaign status filter.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const props = context.propsValue as any
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({
      email: props.email,
      search: props.search,
      listid: props.listId,
      tagid: props.tagId,
      status: props.status,
      limit: Math.min(Math.max(Number(props.limit ?? 100), 1), 100),
      offset: Math.max(Number(props.offset ?? 0), 0),
    })) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
    }
    return acRequest(baseUrl, apiKey, `/contacts?${params.toString()}`)
  },
})

const subscribeContactAction = createAction({
  name: 'subscribe_contact',
  displayName: 'Subscribe Contact to List',
  description: 'Subscribe a contact to a list in ActiveCampaign',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({
      displayName: 'Contact ID',
      description: 'Contact ID',
      required: true,
    }),
    list: listDropdown,
    status: Property.StaticDropdown({
      displayName: 'Status',
      description: 'Subscription status',
      required: true,
      options: {
        options: [
          { label: 'Active', value: '1' },
          { label: 'Unsubscribed', value: '2' },
        ],
      },
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { contact_id, list, status } = context.propsValue as any
    return acRequest(baseUrl, apiKey, '/contactLists', 'POST', {
      contactList: { list, contact: contact_id, status },
    })
  },
})

const unsubscribeContactAction = createAction({
  name: 'unsubscribe_contact_from_list',
  displayName: 'Unsubscribe Contact From List',
  description: 'Unsubscribe a contact from a specific ActiveCampaign list. Requires exact contact and list IDs.',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({
      displayName: 'Contact ID',
      description: 'Contact ID',
      required: true,
    }),
    list: listDropdown,
    confirmUnsubscribe: Property.Checkbox({
      displayName: 'Confirm Unsubscribe',
      description: 'Confirm this contact should be unsubscribed from the selected list.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { contact_id, list, confirmUnsubscribe } = context.propsValue as any
    if (confirmUnsubscribe !== true) throw new Error('Confirm Unsubscribe must be checked before unsubscribing a contact.')
    return acRequest(baseUrl, apiKey, '/contactLists', 'POST', {
      contactList: { list, contact: contact_id, status: '2' },
    })
  },
})

const addTagAction = createAction({
  name: 'add_tag',
  displayName: 'Add Tag to Contact',
  description: 'Add a tag to a contact in ActiveCampaign',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({
      displayName: 'Contact ID',
      description: 'Contact ID',
      required: true,
    }),
    tag: tagDropdown,
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { contact_id, tag } = context.propsValue as any
    return acRequest(baseUrl, apiKey, '/contactTags', 'POST', {
      contactTag: { contact: contact_id, tag },
    })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List ActiveCampaign campaigns with pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { limit, offset } = context.propsValue as any
    const params = new URLSearchParams({
      limit: String(Math.min(Math.max(Number(limit ?? 50), 1), 100)),
      offset: String(Math.max(Number(offset ?? 0), 0)),
    })
    return acRequest(baseUrl, apiKey, `/campaigns?${params.toString()}`)
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get one ActiveCampaign campaign by campaign ID.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { campaignId } = context.propsValue as any
    return acRequest(baseUrl, apiKey, `/campaigns/${encodeURIComponent(campaignId)}`)
  },
})

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a new account (company) in ActiveCampaign',
  requireAuth: true,
  props: {
    name: Property.ShortText({
      displayName: 'Account Name',
      description: 'Account name',
      required: true,
    }),
    accountUrl: Property.ShortText({
      displayName: 'Website URL',
      description: 'Website URL',
      required: false,
    }),
    industry: Property.ShortText({
      displayName: 'Industry',
      description: 'Industry',
      required: false,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { name, accountUrl, industry } = context.propsValue as any
    const account: Record<string, any> = { name }
    if (accountUrl) account.accountUrl = accountUrl
    if (industry) account.industry = industry
    return acRequest(baseUrl, apiKey, '/accounts', 'POST', { account })
  },
})

const updateAccountAction = createAction({
  name: 'update_account',
  displayName: 'Update Account',
  description: 'Update an existing account (company) in ActiveCampaign',
  requireAuth: true,
  props: {
    account_id: Property.ShortText({
      displayName: 'Account ID',
      description: 'Account ID',
      required: true,
    }),
    name: Property.ShortText({
      displayName: 'Account Name',
      description: 'Account name',
      required: false,
    }),
    accountUrl: Property.ShortText({
      displayName: 'Website URL',
      description: 'Website URL',
      required: false,
    }),
    industry: Property.ShortText({
      displayName: 'Industry',
      description: 'Industry',
      required: false,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { account_id, name, accountUrl, industry } = context.propsValue as any
    const account: Record<string, any> = {}
    if (name) account.name = name
    if (accountUrl) account.accountUrl = accountUrl
    if (industry) account.industry = industry
    return acRequest(baseUrl, apiKey, `/accounts/${account_id}`, 'PUT', { account })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ActiveCampaign API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      description: 'HTTP method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'API path relative to {apiUrl}/api/3, e.g. /contacts/123',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Body',
      description: 'Request body (JSON)',
      required: false,
    }),
    query_params: Property.Object({
      displayName: 'Query Parameters',
      description: 'Query parameters',
      required: false,
    }),
  },
  async run(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params && Object.keys(query_params).length > 0) {
      const params = new URLSearchParams(query_params as Record<string, string>)
      const sep = fullPath.includes('?') ? '&' : '?'
      fullPath = `${fullPath}${sep}${params}`
    }
    return acRequest(baseUrl, apiKey, fullPath, method, body)
  },
})

// ============================================================================
// Triggers (5 — Webhook via ActiveCampaign webhook API)
// ============================================================================

const newContactTrigger = createTrigger({
  name: 'new_contact',
  displayName: 'New Contact',
  description: 'Triggers when a new contact subscribes',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const res = await acRequest(baseUrl, apiKey, '/webhooks', 'POST', {
      webhook: {
        name: 'Weavz - subscribe',
        url: context.webhookUrl,
        events: ['subscribe'],
        sources: ['public', 'admin', 'api', 'system'],
      },
    })
    await context.store.put('webhookId', res.webhook.id)
  },
  async onDisable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await acRequest(baseUrl, apiKey, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    const payload = context.payload.body
    return [payload]
  },
})

const updatedContactTrigger = createTrigger({
  name: 'updated_contact',
  displayName: 'Updated Contact',
  description: 'Triggers when a contact is updated',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const res = await acRequest(baseUrl, apiKey, '/webhooks', 'POST', {
      webhook: {
        name: 'Weavz - update',
        url: context.webhookUrl,
        events: ['update'],
        sources: ['public', 'admin', 'api', 'system'],
      },
    })
    await context.store.put('webhookId', res.webhook.id)
  },
  async onDisable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await acRequest(baseUrl, apiKey, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    const payload = context.payload.body
    return [payload]
  },
})

const newDealTrigger = createTrigger({
  name: 'new_deal',
  displayName: 'New Deal',
  description: 'Triggers when a new deal is added',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const res = await acRequest(baseUrl, apiKey, '/webhooks', 'POST', {
      webhook: {
        name: 'Weavz - deal_add',
        url: context.webhookUrl,
        events: ['deal_add'],
        sources: ['public', 'admin', 'api', 'system'],
      },
    })
    await context.store.put('webhookId', res.webhook.id)
  },
  async onDisable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await acRequest(baseUrl, apiKey, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    const payload = context.payload.body
    return [payload]
  },
})

const updatedDealTrigger = createTrigger({
  name: 'updated_deal',
  displayName: 'Updated Deal',
  description: 'Triggers when a deal is updated',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const res = await acRequest(baseUrl, apiKey, '/webhooks', 'POST', {
      webhook: {
        name: 'Weavz - deal_update',
        url: context.webhookUrl,
        events: ['deal_update'],
        sources: ['public', 'admin', 'api', 'system'],
      },
    })
    await context.store.put('webhookId', res.webhook.id)
  },
  async onDisable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await acRequest(baseUrl, apiKey, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    const payload = context.payload.body
    return [payload]
  },
})

const newTagAddedTrigger = createTrigger({
  name: 'new_tag_added',
  displayName: 'New Tag Added to Contact',
  description: 'Triggers when a tag is added to a contact',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const res = await acRequest(baseUrl, apiKey, '/webhooks', 'POST', {
      webhook: {
        name: 'Weavz - contact_tag_add',
        url: context.webhookUrl,
        events: ['contact_tag_add'],
        sources: ['public', 'admin', 'api', 'system'],
      },
    })
    await context.store.put('webhookId', res.webhook.id)
  },
  async onDisable(context) {
    const { baseUrl, apiKey } = getAuth(context)
    const webhookId = await context.store.get('webhookId')
    if (webhookId) {
      await acRequest(baseUrl, apiKey, `/webhooks/${webhookId}`, 'DELETE')
    }
  },
  async run(context) {
    const payload = context.payload.body
    return [payload]
  },
})

// ============================================================================
// Export
// ============================================================================

export const activecampaign = createPiece({
  displayName: 'ActiveCampaign',
  description: 'Automate marketing, sales, and customer engagement with ActiveCampaign',
  logoUrl: 'https://weavz.io/integrations/activecampaign.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: activecampaignAuth,
  actions: [
    createContactAction,
    updateContactAction,
    findContactAction,
    listContactsAction,
    subscribeContactAction,
    unsubscribeContactAction,
    addTagAction,
    listCampaignsAction,
    getCampaignAction,
    createAccountAction,
    updateAccountAction,
    customApiCallAction,
  ],
  triggers: [
    newContactTrigger,
    updatedContactTrigger,
    newDealTrigger,
    updatedDealTrigger,
    newTagAddedTrigger,
  ],
})
