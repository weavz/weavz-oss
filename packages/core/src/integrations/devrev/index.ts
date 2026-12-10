import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.devrev.ai'
const MAX_LIMIT = 100

// Official DevRev developer docs and Postman collection checked 2026-06-21:
// https://developer.devrev.ai/api-reference/getting-started
// https://postman.devrev.ai/

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function boundedNumber(value: unknown, fallback: number, min = 1, max = MAX_LIMIT): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function tokenHeader(auth: unknown): string {
  const token = secretTextValue(auth, 'DevRev token')
  return /\s/.test(token) ? token : `Bearer ${token}`
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function devrevRequest(auth: unknown, path: string, method = 'POST', body?: unknown): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: tokenHeader(auth),
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`DevRev API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const getCurrentUserAction = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Return the DevRev dev user associated with the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return devrevRequest(context.auth, '/dev-users.self', 'GET')
  },
})

const listRevUsersAction = createAction({
  name: 'list_rev_users',
  displayName: 'List Rev Users',
  description: 'List DevRev customer or contact users with cursor and filter support.',
  requireAuth: true,
  props: {
    email: Property.Array({ displayName: 'Emails', required: false }),
    externalRef: Property.Array({ displayName: 'External References', required: false }),
    revOrg: Property.Array({ displayName: 'Rev Org IDs', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    filters: Property.Json({ displayName: 'Additional Filters', description: 'Extra rev-users.list request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/rev-users.list', 'POST', compact({
      ...parseJsonObject(props.filters, 'Additional Filters'),
      email: parseJsonArray(props.email, 'Emails'),
      external_ref: parseJsonArray(props.externalRef, 'External References'),
      rev_org: parseJsonArray(props.revOrg, 'Rev Org IDs'),
      cursor: props.cursor,
      limit: boundedNumber(props.limit, 50),
    }))
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get a DevRev account by ID.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as { accountId: string }
    return devrevRequest(context.auth, '/accounts.get', 'POST', { id: accountId })
  },
})

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List DevRev accounts using the official accounts.list payload.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    filters: Property.Json({ displayName: 'Filters', description: 'DevRev accounts.list request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/accounts.list', 'POST', compact({
      ...parseJsonObject(props.filters, 'Filters'),
      cursor: props.cursor,
      limit: boundedNumber(props.limit, 50),
    }))
  },
})

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a DevRev account with an explicit official request body.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    domains: Property.Array({ displayName: 'Domains', required: false }),
    externalRef: Property.ShortText({ displayName: 'External Reference', required: false }),
    ownedBy: Property.Array({ displayName: 'Owned By IDs', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Extra accounts.create request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/accounts.create', 'POST', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      display_name: props.name,
      domains: parseJsonArray(props.domains, 'Domains'),
      external_ref: props.externalRef,
      owned_by: parseJsonArray(props.ownedBy, 'Owned By IDs'),
      tags: parseJsonArray(props.tags, 'Tags'),
    }))
  },
})

const listConversationsAction = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List DevRev conversations with bounded pagination and optional filters.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    ownedBy: Property.Array({ displayName: 'Owned By IDs', required: false }),
    revOrg: Property.Array({ displayName: 'Rev Org IDs', required: false }),
    stageName: Property.Array({ displayName: 'Stage Names', required: false }),
    filters: Property.Json({ displayName: 'Additional Filters', description: 'Extra conversations.list request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/conversations.list', 'POST', compact({
      ...parseJsonObject(props.filters, 'Additional Filters'),
      cursor: props.cursor,
      limit: boundedNumber(props.limit, 50),
      owned_by: parseJsonArray(props.ownedBy, 'Owned By IDs'),
      rev_org: parseJsonArray(props.revOrg, 'Rev Org IDs'),
      stage: props.stageName ? { name: parseJsonArray(props.stageName, 'Stage Names') } : undefined,
    }))
  },
})

const getConversationAction = createAction({
  name: 'get_conversation',
  displayName: 'Get Conversation',
  description: 'Get a DevRev conversation by ID.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
  },
  async run(context) {
    const { conversationId } = context.propsValue as { conversationId: string }
    return devrevRequest(context.auth, '/conversations.get', 'POST', { id: conversationId })
  },
})

const createConversationAction = createAction({
  name: 'create_conversation',
  displayName: 'Create Conversation',
  description: 'Create a DevRev conversation using the official conversations.create body.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    revOrg: Property.ShortText({ displayName: 'Rev Org ID', required: false }),
    ownedBy: Property.Array({ displayName: 'Owned By IDs', required: false }),
    appliesToParts: Property.Array({ displayName: 'Applies To Part IDs', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Extra conversations.create request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/conversations.create', 'POST', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      title: props.title,
      type: 'support',
      description: props.description,
      rev_org: props.revOrg,
      owned_by: parseJsonArray(props.ownedBy, 'Owned By IDs'),
      applies_to_parts: parseJsonArray(props.appliesToParts, 'Applies To Part IDs'),
    }))
  },
})

const listPartsAction = createAction({
  name: 'list_parts',
  displayName: 'List Parts',
  description: 'List DevRev product parts by name, type, and additional filters.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    type: Property.ShortText({ displayName: 'Type', description: 'For example product, capability, feature, or enhancement.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    filters: Property.Json({ displayName: 'Additional Filters', description: 'Extra parts.list request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/parts.list', 'POST', compact({
      ...parseJsonObject(props.filters, 'Additional Filters'),
      name: props.name,
      type: props.type,
      cursor: props.cursor,
      limit: boundedNumber(props.limit, 50),
    }))
  },
})

const createWorkAction = createAction({
  name: 'create_work',
  displayName: 'Create Work',
  description: 'Create a DevRev work item such as an issue, ticket, or task using the official works.create body.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    type: Property.ShortText({ displayName: 'Work Type', description: 'Official DevRev work type, such as issue, ticket, or task.', required: true }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    appliesToPart: Property.ShortText({ displayName: 'Applies To Part ID', required: true }),
    ownedBy: Property.Array({ displayName: 'Owned By IDs', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Extra works.create request body fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return devrevRequest(context.auth, '/works.create', 'POST', compact({
      ...parseJsonObject(props.additionalFields, 'Additional Fields'),
      title: props.title,
      type: props.type,
      body: props.body,
      applies_to_part: props.appliesToPart,
      owned_by: parseJsonArray(props.ownedBy, 'Owned By IDs'),
    }))
  },
})

export const devrev = createPiece({
  displayName: 'DevRev',
  description: 'Automate DevRev customer, account, conversation, product-part, and work item workflows.',
  logoUrl: 'https://weavz.io/integrations/devrev.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.SALES_AND_CRM, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'DevRev PAT or bearer token. Tokens are sent in the Authorization header.',
    required: true,
  }),
  actions: [
    getCurrentUserAction,
    listRevUsersAction,
    getAccountAction,
    listAccountsAction,
    createAccountAction,
    listConversationsAction,
    getConversationAction,
    createConversationAction,
    listPartsAction,
    createWorkAction,
  ],
  triggers: [],
})
