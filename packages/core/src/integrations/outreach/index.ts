import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.outreach.io/api/v2'
const MAX_PAGE_SIZE = 100

// Official Outreach docs checked 2026-06-21:
// https://developers.outreach.io/api
// https://developers.outreach.io/api/getting-started
// https://developers.outreach.io/api/oauth
// https://developers.outreach.io/api/webhooks
// API version: Outreach REST API v2, JSON:API 1.0.

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string })?.access_token
  if (!token) throw new Error('Outreach OAuth access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: unknown, label: string): string {
  const segment = String(value ?? '').trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error(`Outreach ${label} must be a single path segment.`)
  }
  return encodeURIComponent(segment)
}

function boundedPageSize(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return 25
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(number)))
}

function appendQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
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
  const errors = (payload as { errors?: Array<JsonObject> }).errors
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0]
    const detail = first.detail ?? first.title
    if (typeof detail === 'string') return detail
  }
  const value = (payload as JsonObject).message ?? (payload as JsonObject).error
  return typeof value === 'string' && value ? value : fallback
}

async function outreachRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = options.method ?? 'GET'
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/vnd.api+json',
      Authorization: `Bearer ${accessToken(auth)}`,
      'Content-Type': 'application/vnd.api+json',
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) throw new Error(`Outreach API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  return parsed
}

function pageProps() {
  return {
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'Optional Outreach JSON:API sort, for example -updatedAt.', required: false }),
  }
}

function pageQuery(props: JsonObject): JsonObject {
  return cleanObject({
    'page[size]': boundedPageSize(props.pageSize),
    'page[number]': hasValue(props.pageNumber) ? Math.max(1, Math.trunc(Number(props.pageNumber))) : 1,
    sort: props.sort,
  })
}

function jsonApiBody(type: string, attributes: JsonObject, relationships?: JsonObject): JsonObject {
  return { data: cleanObject({ type, attributes: cleanObject(attributes), relationships }) }
}

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = context.payload
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const body = (payload as JsonObject).body
    if (body && typeof body === 'object' && !Array.isArray(body)) return body as JsonObject
    return payload as JsonObject
  }
  return {}
}

const listProspectsAction = createAction({
  name: 'list_prospects',
  displayName: 'List Prospects',
  description: 'List Outreach prospects with bounded pagination and optional filters.',
  requireAuth: true,
  props: {
    ...pageProps(),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO 8601 timestamp mapped to filter[updatedAt][gt].', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return outreachRequest(context.auth, '/prospects', {
      query: cleanObject({
        ...pageQuery(props),
        'filter[emails]': props.email,
        'filter[account][id]': props.accountId,
        'filter[updatedAt][gt]': props.updatedAfter,
      }),
    })
  },
})

const getProspectAction = createAction({
  name: 'get_prospect',
  displayName: 'Get Prospect',
  description: 'Get a specific Outreach prospect by ID.',
  requireAuth: true,
  props: {
    prospectId: Property.ShortText({ displayName: 'Prospect ID', required: true }),
  },
  async run(context) {
    const { prospectId } = context.propsValue as unknown as { prospectId: string }
    return outreachRequest(context.auth, `/prospects/${encodeSegment(prospectId, 'prospect ID')}`)
  },
})

const createProspectAction = createAction({
  name: 'create_prospect',
  displayName: 'Create Prospect',
  description: 'Create a new Outreach prospect.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    company: Property.ShortText({ displayName: 'Company', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    additionalAttributes: Property.Json({ displayName: 'Additional Attributes', description: 'Optional JSON object merged into prospect attributes.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const relationships = props.accountId ? { account: { data: { type: 'account', id: String(props.accountId) } } } : undefined
    return outreachRequest(context.auth, '/prospects', {
      method: 'POST',
      body: jsonApiBody('prospect', {
        ...parseJsonObject(props.additionalAttributes, 'Additional Attributes'),
        firstName: props.firstName,
        lastName: props.lastName,
        company: props.company,
        title: props.title,
        emails: [props.email],
      }, relationships),
    })
  },
})

const updateProspectAction = createAction({
  name: 'update_prospect',
  displayName: 'Update Prospect',
  description: 'Update explicit attributes on a single Outreach prospect.',
  requireAuth: true,
  props: {
    prospectId: Property.ShortText({ displayName: 'Prospect ID', required: true }),
    attributes: Property.Json({ displayName: 'Attributes', description: 'JSON object of Outreach prospect attributes to patch.', required: true }),
  },
  async run(context) {
    const { prospectId, attributes } = context.propsValue as unknown as { prospectId: string; attributes: unknown }
    return outreachRequest(context.auth, `/prospects/${encodeSegment(prospectId, 'prospect ID')}`, {
      method: 'PATCH',
      body: jsonApiBody('prospect', parseJsonObject(attributes, 'Attributes')),
    })
  },
})

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Outreach accounts with bounded pagination.',
  requireAuth: true,
  props: {
    ...pageProps(),
    name: Property.ShortText({ displayName: 'Name Contains', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO 8601 timestamp mapped to filter[updatedAt][gt].', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return outreachRequest(context.auth, '/accounts', {
      query: cleanObject({ ...pageQuery(props), 'filter[name]': props.name, 'filter[updatedAt][gt]': props.updatedAfter }),
    })
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a specific Outreach account by ID.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as unknown as { accountId: string }
    return outreachRequest(context.auth, `/accounts/${encodeSegment(accountId, 'account ID')}`)
  },
})

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a new Outreach account.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    additionalAttributes: Property.Json({ displayName: 'Additional Attributes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return outreachRequest(context.auth, '/accounts', {
      method: 'POST',
      body: jsonApiBody('account', {
        ...parseJsonObject(props.additionalAttributes, 'Additional Attributes'),
        name: props.name,
        domain: props.domain,
      }),
    })
  },
})

const listSequencesAction = createAction({
  name: 'list_sequences',
  displayName: 'List Sequences',
  description: 'List Outreach sequences with bounded pagination.',
  requireAuth: true,
  props: pageProps(),
  async run(context) {
    return outreachRequest(context.auth, '/sequences', { query: pageQuery(context.propsValue as JsonObject) })
  },
})

const listSequenceStatesAction = createAction({
  name: 'list_sequence_states',
  displayName: 'List Sequence States',
  description: 'List Outreach prospect sequence states.',
  requireAuth: true,
  props: {
    ...pageProps(),
    prospectId: Property.ShortText({ displayName: 'Prospect ID', required: false }),
    sequenceId: Property.ShortText({ displayName: 'Sequence ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return outreachRequest(context.auth, '/sequenceStates', {
      query: cleanObject({
        ...pageQuery(props),
        'filter[prospect][id]': props.prospectId,
        'filter[sequence][id]': props.sequenceId,
      }),
    })
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Outreach tasks with bounded pagination and optional due-date filters.',
  requireAuth: true,
  props: {
    ...pageProps(),
    dueAfter: Property.ShortText({ displayName: 'Due After', description: 'ISO 8601 timestamp.', required: false }),
    dueBefore: Property.ShortText({ displayName: 'Due Before', description: 'ISO 8601 timestamp.', required: false }),
    prospectId: Property.ShortText({ displayName: 'Prospect ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return outreachRequest(context.auth, '/tasks', {
      query: cleanObject({
        ...pageQuery(props),
        'filter[dueAt][gt]': props.dueAfter,
        'filter[dueAt][lt]': props.dueBefore,
        'filter[prospect][id]': props.prospectId,
      }),
    })
  },
})

const listCallsAction = createAction({
  name: 'list_calls',
  displayName: 'List Calls',
  description: 'List Outreach call records with bounded pagination and date filters.',
  requireAuth: true,
  props: {
    ...pageProps(),
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'ISO 8601 timestamp.', required: false }),
    createdBefore: Property.ShortText({ displayName: 'Created Before', description: 'ISO 8601 timestamp.', required: false }),
    prospectId: Property.ShortText({ displayName: 'Prospect ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return outreachRequest(context.auth, '/calls', {
      query: cleanObject({
        ...pageQuery(props),
        'filter[createdAt][gt]': props.createdAfter,
        'filter[createdAt][lt]': props.createdBefore,
        'filter[prospect][id]': props.prospectId,
      }),
    })
  },
})

const outreachWebhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Outreach webhook events. Configure an Outreach webhook to this URL; raw body signature verification is not available in this trigger runtime.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    resource: Property.ShortText({ displayName: 'Resource', description: 'Optional resource filter, for example prospect, account, call, or task.', required: false }),
    action: Property.StaticDropdown({
      displayName: 'Action',
      required: false,
      options: {
        options: [
          { label: 'Any', value: '' },
          { label: 'Created', value: 'created' },
          { label: 'Updated', value: 'updated' },
          { label: 'Destroyed', value: 'destroyed' },
        ],
      },
    }),
    setupNote: Property.MarkDown({
      value: 'Create an Outreach webhook subscription and paste this trigger URL as the HTTPS destination. Outreach can sign payloads with Outreach-Webhook-Signature when a secret is configured, but this trigger does not receive raw body bytes for verification.',
    }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = webhookBody(context as unknown as { payload?: unknown })
    const data = (body.data && typeof body.data === 'object') ? body.data as JsonObject : body
    const props = context.propsValue as unknown as { resource?: string; action?: string }
    const resource = String(data.type ?? body.resource ?? '').toLowerCase()
    const action = String((data.attributes as JsonObject | undefined)?.action ?? body.action ?? '').toLowerCase()
    if (props.resource && resource && resource !== props.resource.toLowerCase()) return []
    if (props.action && action && action !== props.action.toLowerCase()) return []
    return [{ ...body, _resource: resource, _action: action }]
  },
})

export const outreach = createPiece({
  displayName: 'Outreach',
  description: 'Sales engagement platform for prospects, accounts, sequences, tasks, and calls.',
  logoUrl: 'https://weavz.io/integrations/outreach.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Outreach account',
    required: true,
    authUrl: 'https://api.outreach.io/oauth/authorize',
    tokenUrl: 'https://api.outreach.io/oauth/token',
    scope: [],
  }),
  actions: [
    listProspectsAction,
    getProspectAction,
    createProspectAction,
    updateProspectAction,
    listAccountsAction,
    getAccountAction,
    createAccountAction,
    listSequencesAction,
    listSequenceStatesAction,
    listTasksAction,
    listCallsAction,
  ],
  triggers: [outreachWebhookEventTrigger],
})
