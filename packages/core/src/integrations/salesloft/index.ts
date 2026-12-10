import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.salesloft.com/v2'
const MAX_PER_PAGE = 100

// Official Salesloft docs checked 2026-06-21:
// https://developers.salesloft.com/docs/platform/api-basics/
// https://developers.salesloft.com/docs/platform/api-basics/oauth-authentication/
// https://developers.salesloft.com/docs/platform/api-basics/scopes/
// https://developers.salesloft.com/docs/platform/api-basics/rate-limits/
// https://developers.salesloft.com/docs/platform/webhooks/
// API version: Salesloft API v2.

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string })?.access_token
  if (!token) throw new Error('Salesloft OAuth access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Salesloft ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPerPage(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 25
  return Math.max(1, Math.min(MAX_PER_PAGE, Math.trunc(number)))
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function parseJsonObject(value: unknown, label: string, fallback: JsonObject = {}): JsonObject {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function appendQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return String(payload || fallback)
  const value = (payload as JsonObject).message ?? (payload as JsonObject).error ?? (payload as JsonObject).errors
  if (typeof value === 'string' && value) return value
  return fallback
}

async function salesloftRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken(auth)}`,
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Salesloft API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function pageProps() {
  return {
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100. Avoid high page numbers because Salesloft applies extra cost after page 100.', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  }
}

function pageQuery(props: JsonObject): JsonObject {
  return {
    per_page: boundedPerPage(props.perPage),
    page: hasValue(props.page) ? Math.max(1, Math.trunc(Number(props.page))) : 1,
  }
}

function readAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  extraProps?: Record<string, any>
  query?: (props: JsonObject) => JsonObject
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      ...pageProps(),
      ...(config.extraProps ?? {}),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return salesloftRequest(context.auth, config.path, { query: cleanObject({ ...pageQuery(props), ...(config.query?.(props) ?? {}) }) })
    },
  })
}

function getAction(config: { name: string; displayName: string; description: string; idName: string; idDisplay: string; path: (id: string) => string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idName]: Property.ShortText({ displayName: config.idDisplay, required: true }),
    },
    async run(context) {
      const id = (context.propsValue as JsonObject)[config.idName]
      return salesloftRequest(context.auth, config.path(encodeSegment(id, config.idDisplay)))
    },
  })
}

const listPeopleAction = readAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List Salesloft people with bounded pagination and optional filters.',
  path: '/people',
  extraProps: {
    emailAddress: Property.ShortText({ displayName: 'Email Address', required: false }),
    updatedAtGte: Property.ShortText({ displayName: 'Updated At GTE', description: 'ISO 8601 timestamp.', required: false }),
  },
  query: props => ({ email_address: props.emailAddress, updated_at: props.updatedAtGte }),
})

const getPersonAction = getAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get a specific Salesloft person by ID.',
  idName: 'personId',
  idDisplay: 'Person ID',
  path: id => `/people/${id}`,
})

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a new person in Salesloft.',
  requireAuth: true,
  props: {
    emailAddress: Property.ShortText({ displayName: 'Email Address', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional JSON object merged into the request body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return salesloftRequest(context.auth, '/people', {
      method: 'POST',
      body: cleanObject({
        ...parseJsonObject(props.additionalFields, 'Additional Fields'),
        email_address: props.emailAddress,
        first_name: props.firstName,
        last_name: props.lastName,
        phone: props.phone,
        title: props.title,
        account_id: props.accountId,
      }),
    })
  },
})

const updatePersonAction = createAction({
  name: 'update_person',
  displayName: 'Update Person',
  description: 'Update explicit fields on a single Salesloft person.',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'JSON object of Salesloft person fields to update.', required: true }),
  },
  async run(context) {
    const { personId, fields } = context.propsValue as unknown as { personId: string; fields: unknown }
    return salesloftRequest(context.auth, `/people/${encodeSegment(personId, 'person ID')}`, {
      method: 'PUT',
      body: parseJsonObject(fields, 'Fields'),
    })
  },
})

const listAccountsAction = readAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Salesloft accounts.',
  path: '/accounts',
  extraProps: {
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    updatedAtGte: Property.ShortText({ displayName: 'Updated At GTE', description: 'ISO 8601 timestamp.', required: false }),
  },
  query: props => ({ domain: props.domain, updated_at: props.updatedAtGte }),
})

const getAccountAction = getAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a specific Salesloft account by ID.',
  idName: 'accountId',
  idDisplay: 'Account ID',
  path: id => `/accounts/${id}`,
})

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a Salesloft account.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return salesloftRequest(context.auth, '/accounts', {
      method: 'POST',
      body: cleanObject({
        ...parseJsonObject(props.additionalFields, 'Additional Fields'),
        name: props.name,
        domain: props.domain,
        phone: props.phone,
        city: props.city,
        state: props.state,
        country: props.country,
      }),
    })
  },
})

const listCadencesAction = readAction({
  name: 'list_cadences',
  displayName: 'List Cadences',
  description: 'List Salesloft cadences.',
  path: '/cadences',
})

const getCadenceAction = getAction({
  name: 'get_cadence',
  displayName: 'Get Cadence',
  description: 'Get a specific Salesloft cadence by ID.',
  idName: 'cadenceId',
  idDisplay: 'Cadence ID',
  path: id => `/cadences/${id}`,
})

const listCadenceMembershipsAction = readAction({
  name: 'list_cadence_memberships',
  displayName: 'List Cadence Memberships',
  description: 'List Salesloft cadence memberships for people and cadences.',
  path: '/cadence_memberships',
  extraProps: {
    personId: Property.ShortText({ displayName: 'Person ID', required: false }),
    cadenceId: Property.ShortText({ displayName: 'Cadence ID', required: false }),
  },
  query: props => ({ person_id: props.personId, cadence_id: props.cadenceId }),
})

const listTasksAction = readAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Salesloft tasks.',
  path: '/tasks',
  extraProps: {
    personId: Property.ShortText({ displayName: 'Person ID', required: false }),
    dueOn: Property.ShortText({ displayName: 'Due On', description: 'YYYY-MM-DD.', required: false }),
  },
  query: props => ({ person_id: props.personId, due_on: props.dueOn }),
})

const listCallsAction = readAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List Salesloft activity call records.',
  path: '/activities/calls',
  extraProps: {
    personId: Property.ShortText({ displayName: 'Person ID', required: false }),
    updatedAtGte: Property.ShortText({ displayName: 'Updated At GTE', description: 'ISO 8601 timestamp.', required: false }),
  },
  query: props => ({ person_id: props.personId, updated_at: props.updatedAtGte }),
})

const listWebhookSubscriptionsAction = readAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List Salesloft webhook subscriptions for this application.',
  path: '/webhook_subscriptions',
})

const createWebhookSubscriptionAction = createAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create a Salesloft webhook subscription for one event type and callback URL.',
  requireAuth: true,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Salesloft event_type, for example person_created or account_updated.', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
  },
  async run(context) {
    const { eventType, callbackUrl } = context.propsValue as unknown as { eventType: string; callbackUrl: string }
    return salesloftRequest(context.auth, '/webhook_subscriptions', {
      method: 'POST',
      body: { event_type: eventType, callback_url: callbackUrl },
    })
  },
})

const deleteWebhookSubscriptionAction = createAction({
  name: 'delete_webhook_subscription',
  displayName: 'Delete Webhook Subscription',
  description: 'Delete a specific Salesloft webhook subscription. Requires exact subscription ID and confirmation.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { subscriptionId, confirmDelete } = context.propsValue as unknown as { subscriptionId: string; confirmDelete: boolean }
    if (confirmDelete !== true) throw new Error('Deleting a Salesloft webhook subscription requires confirmation.')
    return salesloftRequest(context.auth, `/webhook_subscriptions/${encodeSegment(subscriptionId, 'subscription ID')}`, { method: 'DELETE' })
  },
})

const salesloftWebhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Salesloft webhook events. Create a Salesloft webhook subscription that points at this trigger URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type', description: 'Optional Salesloft event_type filter.', required: false }),
    setupNote: Property.MarkDown({
      value: 'Use the Create Webhook Subscription action or Salesloft API to point one event type at this trigger URL. Salesloft sends delivery headers; this trigger does not claim signature verification.',
    }),
  },
  sampleData: {
    event_type: 'person_created',
    data: { id: 123, email_address: 'buyer@example.com' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const payload = context.payload
    const body = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? ((payload as JsonObject).body && typeof (payload as JsonObject).body === 'object' ? (payload as JsonObject).body as JsonObject : payload as JsonObject)
      : {}
    const props = context.propsValue as unknown as { eventType?: string }
    const eventType = String(body.event_type ?? body.eventType ?? '')
    if (props.eventType && eventType && eventType !== props.eventType) return []
    return [{ ...body, _event_type: eventType }]
  },
})

export const salesloft = createPiece({
  displayName: 'Salesloft',
  description: 'Sales engagement platform for people, accounts, cadences, tasks, calls, and webhook events.',
  logoUrl: 'https://weavz.io/integrations/salesloft.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Salesloft account',
    required: true,
    authUrl: 'https://accounts.salesloft.com/oauth/authorize',
    tokenUrl: 'https://accounts.salesloft.com/oauth/token',
    scope: [],
  }),
  actions: [
    listPeopleAction,
    getPersonAction,
    createPersonAction,
    updatePersonAction,
    listAccountsAction,
    getAccountAction,
    createAccountAction,
    listCadencesAction,
    getCadenceAction,
    listCadenceMembershipsAction,
    listTasksAction,
    listCallsAction,
    listWebhookSubscriptionsAction,
    createWebhookSubscriptionAction,
    deleteWebhookSubscriptionAction,
  ],
  triggers: [salesloftWebhookEventTrigger],
})
