import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.virtuoussoftware.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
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

async function virtuousRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(auth, 'Virtuous bearer token or API key')}`,
      ...(options.method && options.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Virtuous CRM API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const pagingProps = {
  skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  take: Property.Number({ displayName: 'Take', required: false, defaultValue: 25 }),
  sortBy: Property.ShortText({ displayName: 'Sort By', required: false }),
  descending: Property.Checkbox({ displayName: 'Descending', required: false }),
}

function getAction(name: string, displayName: string, path: (id: string) => string, idLabel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: idLabel, required: true }) },
    async run(context) {
      const props = context.propsValue as { id: string }
      return virtuousRequest(context.auth, path(props.id))
    },
  })
}

function queryAction(name: string, displayName: string, path: string, description: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...pagingProps, ...extraProps },
    async run(context) {
      return virtuousRequest(context.auth, path, { query: context.propsValue as JsonObject })
    },
  })
}

function bodyAction(name: string, displayName: string, path: (props: JsonObject) => string, method: string, description: string, props: Record<string, any>) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as JsonObject
      return virtuousRequest(context.auth, path(values), { method, body: isRecord(values.body) ? values.body : {} })
    },
  })
}

const searchContactsAction = createAction({
  name: 'search_contacts',
  displayName: 'Search Contacts',
  description: 'Search Virtuous contacts using the Contact/Search endpoint.',
  requireAuth: true,
  props: {
    search: Property.Json({ displayName: 'Search Body', description: 'Virtuous Contact/Search request body.', required: true }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    take: Property.Number({ displayName: 'Take', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as { search: JsonObject; skip?: number; take?: number }
    return virtuousRequest(context.auth, '/api/Contact/Search', { method: 'POST', query: { skip: props.skip, take: props.take }, body: props.search })
  },
})
const findContactAction = queryAction('find_contact', 'Find Contact', '/api/Contact/Find', 'Find a Virtuous contact by email or reference.', {
  email: Property.ShortText({ displayName: 'Email', required: false }),
  referenceSource: Property.ShortText({ displayName: 'Reference Source', required: false }),
  referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
})
const getContactAction = getAction('get_contact', 'Get Contact', (id) => `/api/Contact/${encodeURIComponent(id)}`, 'Contact ID', 'Get a Virtuous contact.')
const createContactAction = bodyAction('create_contact', 'Create Contact', () => '/api/Contact', 'POST', 'Create a Virtuous contact.', {
  body: Property.Json({ displayName: 'Contact Body', required: true }),
})
const updateContactAction = bodyAction('update_contact', 'Update Contact', (props) => `/api/Contact/${encodeURIComponent(String(props.contactId))}`, 'PUT', 'Update a Virtuous contact.', {
  contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  body: Property.Json({ displayName: 'Contact Body', required: true }),
})
const archiveContactAction = createAction({
  name: 'archive_contact',
  displayName: 'Archive Contact',
  description: 'Archive a Virtuous contact.',
  requireAuth: true,
  props: { contactId: Property.ShortText({ displayName: 'Contact ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { contactId: string }
    return virtuousRequest(context.auth, `/api/Contact/Archive/${encodeURIComponent(props.contactId)}`, { method: 'POST' })
  },
})
const createContactTransactionAction = bodyAction('create_contact_transaction', 'Create Contact Transaction', () => '/api/Contact/Transaction', 'POST', 'Submit a contact transaction for Virtuous matching/import processing.', {
  body: Property.Json({ displayName: 'Contact Transaction Body', required: true }),
})

const getGiftAction = getAction('get_gift', 'Get Gift', (id) => `/api/Gift/${encodeURIComponent(id)}`, 'Gift ID', 'Get a Virtuous gift.')
const listGiftsByContactAction = createAction({
  name: 'list_gifts_by_contact',
  displayName: 'List Gifts By Contact',
  description: 'List gifts for a contact.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { contactId: string; skip?: number; take?: number; sortBy?: string; descending?: boolean }
    return virtuousRequest(context.auth, `/api/Gift/ByContact/${encodeURIComponent(props.contactId)}`, { query: props as unknown as JsonObject })
  },
})
const createGiftTransactionAction = bodyAction('create_gift_transaction', 'Create Gift Transaction', () => '/api/v2/Gift/Transaction', 'POST', 'Submit a gift transaction for Virtuous matching/import processing.', {
  body: Property.Json({ displayName: 'Gift Transaction Body', required: true }),
})
const createGiftReversalAction = bodyAction('create_gift_reversing_transaction', 'Create Gift Reversing Transaction', () => '/api/Gift/ReversingTransaction', 'POST', 'Create a reversing gift transaction.', {
  body: Property.Json({ displayName: 'Reversing Transaction Body', required: true }),
})
const queryGiftsAction = bodyAction('query_gifts', 'Query Gifts', () => '/api/Gift/Query', 'POST', 'Query Virtuous gifts with an explicit query body.', {
  body: Property.Json({ displayName: 'Gift Query Body', required: true }),
})
const listProjectsAction = queryAction('list_projects', 'List Projects', '/api/Project', 'List Virtuous projects/campaign designations.')
const createNoteAction = bodyAction('create_contact_note', 'Create Contact Note', () => '/api/ContactNote', 'POST', 'Create a contact note in Virtuous.', {
  body: Property.Json({ displayName: 'Note Body', required: true }),
})

const newGiftTrigger = createTrigger({
  name: 'new_gift',
  displayName: 'New Gift',
  description: 'Polls Virtuous gifts sorted by modified/create fields and returns records not seen previously.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { take: Property.Number({ displayName: 'Take', required: false, defaultValue: 25 }) },
  sampleData: { id: 123, amount: 50 },
  async onEnable(context) {
    await context.store.put('seenGiftIds', [])
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { take?: number }
    const seen = (await context.store.get('seenGiftIds') as string[]) || []
    const result = await virtuousRequest(context.auth, '/api/Gift/Query', { method: 'POST', query: { take: props.take ?? 25 }, body: {} })
    const values = Array.isArray(result) ? result : isRecord(result) && Array.isArray(result.items) ? result.items : []
    const fresh = values.filter((item) => isRecord(item) && !seen.includes(String(item.id)))
    await context.store.put('seenGiftIds', values.filter(isRecord).map((item) => String(item.id)).slice(0, 100))
    return fresh
  },
})

export const virtuousCrm = createPiece({
  displayName: 'Virtuous CRM',
  description: 'Responsive fundraising CRM for contacts, gift transactions, projects, and contact notes.',
  logoUrl: 'https://weavz.io/integrations/virtuous-crm.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'Virtuous Bearer Token',
    description: 'Virtuous CRM API bearer token or API key. OAuth user token flows should be managed outside the integration connection.',
    required: true,
  }),
  actions: [
    searchContactsAction,
    findContactAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    archiveContactAction,
    createContactTransactionAction,
    getGiftAction,
    listGiftsByContactAction,
    createGiftTransactionAction,
    createGiftReversalAction,
    queryGiftsAction,
    listProjectsAction,
    createNoteAction,
  ],
  triggers: [newGiftTrigger],
})
