import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { legacySecretTextValue, oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.lawmatics.com/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => hasValue(value)))
}

function tokenFromAuth(auth: unknown): string {
  try {
    return oauthAccessToken(auth, 'Lawmatics OAuth access token')
  } catch {
    const legacy = legacySecretTextValue(auth)
    if (legacy) return legacy
    throw new Error('Lawmatics OAuth access token or legacy bearer token is required.')
  }
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

async function lawmaticsRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>, queryParams?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Lawmatics API path must start with /.')
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Authorization: `Bearer ${tokenFromAuth(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Lawmatics API error (${response.status}): ${text || response.statusText}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function boundedLimit(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 25
  return Math.max(1, Math.min(100, Math.trunc(parsed)))
}

function id(value: unknown, label: string): string {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error(`${label} is required.`)
  return encodeURIComponent(raw)
}

function listAction(name: string, displayName: string, description: string, resource: string, extraProps: JsonObject = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return lawmaticsRequest(context.auth, `/${resource}`, 'GET', undefined, compactObject({
        limit: boundedLimit(props.limit),
        page: Math.max(1, Math.trunc(Number(props.page ?? 1))),
        q: props.query,
        contact_id: props.contactId,
        status: props.status,
      }))
    },
  })
}

function getAction(name: string, displayName: string, description: string, resource: string, idProp: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { [idProp]: Property.ShortText({ displayName: 'ID', required: true }) },
    async run(context) {
      const props = context.propsValue as JsonObject
      return lawmaticsRequest(context.auth, `/${resource}/${id(props[idProp], 'ID')}`)
    },
  })
}

function jsonAction(name: string, displayName: string, description: string, resource: string, method: string, idProp?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...(idProp ? { [idProp]: Property.ShortText({ displayName: 'ID', required: true }) } : {}),
      body: Property.Json({ displayName: 'Body', description: `Lawmatics ${resource} payload.`, required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const path = idProp ? `/${resource}/${id(props[idProp], 'ID')}` : `/${resource}`
      return lawmaticsRequest(context.auth, path, method, method !== 'DELETE' ? (props.body as JsonObject | undefined) ?? {} : undefined)
    },
  })
}

const listContactsAction = listAction('list_contacts', 'List Contacts', 'List Lawmatics contacts with narrow pagination.', 'contacts', {
  query: Property.ShortText({ displayName: 'Search Query', required: false }),
})
const getContactAction = getAction('get_contact', 'Get Contact', 'Get one Lawmatics contact by ID.', 'contacts', 'contactId')

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Lawmatics contact.',
  requireAuth: true,
  props: {
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
  },
  async run(context) {
    return lawmaticsRequest(context.auth, '/contacts', 'POST', compactObject(context.propsValue as JsonObject))
  },
})

const updateContactAction = jsonAction('update_contact', 'Update Contact', 'Update a Lawmatics contact by ID.', 'contacts', 'PATCH', 'contactId')
const deleteContactAction = jsonAction('delete_contact', 'Delete Contact', 'Delete a Lawmatics contact by ID.', 'contacts', 'DELETE', 'contactId')

const listMattersAction = listAction('list_matters', 'List Matters', 'List Lawmatics matters/prospects with narrow filters.', 'matters', {
  contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
  status: Property.ShortText({ displayName: 'Status', required: false }),
})
const getMatterAction = getAction('get_matter', 'Get Matter', 'Get one Lawmatics matter by ID.', 'matters', 'matterId')
const createMatterAction = jsonAction('create_matter', 'Create Matter', 'Create a Lawmatics matter/prospect.', 'matters', 'POST')
const updateMatterAction = jsonAction('update_matter', 'Update Matter', 'Update a Lawmatics matter by ID.', 'matters', 'PATCH', 'matterId')
const deleteMatterAction = jsonAction('delete_matter', 'Delete Matter', 'Delete a Lawmatics matter by ID.', 'matters', 'DELETE', 'matterId')

const listPipelinesAction = createAction({
  name: 'list_pipelines',
  displayName: 'List Pipelines',
  description: 'List Lawmatics pipelines.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lawmaticsRequest(context.auth, '/pipelines')
  },
})

const createNoteAction = jsonAction('create_note', 'Create Note', 'Create a Lawmatics note.', 'notes', 'POST')
const getNoteAction = getAction('get_note', 'Get Note', 'Get one Lawmatics note by ID.', 'notes', 'noteId')
const updateNoteAction = jsonAction('update_note', 'Update Note', 'Update a Lawmatics note by ID.', 'notes', 'PATCH', 'noteId')
const deleteNoteAction = jsonAction('delete_note', 'Delete Note', 'Delete a Lawmatics note by ID.', 'notes', 'DELETE', 'noteId')

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Lawmatics API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: JsonObject }
    return lawmaticsRequest(context.auth, path, method, body)
  },
})

function pollingTrigger(name: string, displayName: string, description: string, path: string, timestampKeys: string[]) {
  const storeKey = `lawmatics:${name}:lastPoll`
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { id: '123', updated_at: '2026-06-22T12:00:00Z' },
    async onEnable(context) {
      await context.store.put(storeKey, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(storeKey)
    },
    async run(context) {
      const lastPoll = await context.store.get<string>(storeKey) || new Date(0).toISOString()
      const result = await lawmaticsRequest(context.auth, path)
      await context.store.put(storeKey, new Date().toISOString())
      const items = Array.isArray(result) ? result : ((result as JsonObject).data as unknown[] | undefined) ?? ((result as JsonObject).records as unknown[] | undefined) ?? []
      return items.filter((item) => {
        if (!item || typeof item !== 'object') return false
        const record = item as JsonObject
        const value = timestampKeys.map((key) => record[key]).find((entry) => typeof entry === 'string') as string | undefined
        return !!value && new Date(value) > new Date(lastPoll)
      })
    },
  })
}

const contactCreatedTrigger = pollingTrigger('contact_created', 'Contact Created', 'Triggers when a new Lawmatics contact is created after the first-run baseline.', '/contacts?sort=-created_at', ['created_at', 'createdAt'])
const matterUpdatedTrigger = pollingTrigger('matter_updated', 'Matter Updated', 'Triggers when a Lawmatics matter has a newer updated timestamp after the first-run baseline.', '/matters?sort=-updated_at', ['updated_at', 'updatedAt'])

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Lawmatics outbound webhook payloads after configuring this Weavz webhook URL in Lawmatics Developer Tools.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { event: 'matter.updated', matter: { id: '123' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

const lawmaticsOAuth = PieceAuth.OAuth2({
  displayName: 'Lawmatics OAuth2',
  description: 'Connect Lawmatics with OAuth2 through the workspace connection flow.',
  required: true,
  authUrl: 'https://api.lawmatics.com/oauth/authorize',
  tokenUrl: 'https://api.lawmatics.com/oauth/token',
  scope: [],
})

const lawmaticsLegacyBearer = PieceAuth.SecretText({
  displayName: 'Legacy Bearer Token',
  description: 'Existing Lawmatics bearer token/API key connection. Prefer OAuth2 for new connections when available.',
  required: true,
})

export const lawmatics = createPiece({
  displayName: 'Lawmatics',
  description: 'Legal CRM and client intake automation for contacts, matters, notes, pipelines, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/lawmatics.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: [lawmaticsOAuth, lawmaticsLegacyBearer],
  actions: [
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listMattersAction,
    getMatterAction,
    createMatterAction,
    updateMatterAction,
    deleteMatterAction,
    listPipelinesAction,
    createNoteAction,
    getNoteAction,
    updateNoteAction,
    deleteNoteAction,
    customApiCallAction,
  ],
  triggers: [contactCreatedTrigger, matterUpdatedTrigger, webhookEventTrigger],
})
