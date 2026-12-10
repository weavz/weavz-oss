import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.usepylon.com'
const MAX_LIST_LIMIT = 250

// Official Pylon API docs checked 2026-06-21:
// https://docs.usepylon.com/pylon-docs/developer/api
// https://docs.usepylon.com/pylon-docs/developer/api/api-reference/issues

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

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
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

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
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

async function pylonRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const token = secretTextValue(auth, 'Pylon API token')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Pylon API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const getMeAction = createAction({
  name: 'get_me',
  displayName: 'Get Me',
  description: 'Validate the Pylon API token and return organization/user context.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pylonRequest(context.auth, '/me')
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List Pylon issues within a required RFC3339 time range. Pylon limits this endpoint to a 30-day range.',
  requireAuth: true,
  props: {
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'RFC3339 start timestamp.', required: true }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'RFC3339 end timestamp, no more than 30 days after Start Time.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pylonRequest(context.auth, appendQuery('/issues', {
      start_time: props.startTime,
      end_time: props.endTime,
    }))
  },
})

const searchIssuesAction = createAction({
  name: 'search_issues',
  displayName: 'Search Issues',
  description: 'Search Pylon issues with the official filter expression payload.',
  requireAuth: true,
  props: {
    filter: Property.Json({
      displayName: 'Filter',
      description: 'Pylon issue search filter object, for example field/operator/value conditions from the API docs.',
      required: true,
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum results to request when supported by the API.', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pylonRequest(context.auth, '/issues/search', 'POST', compact({
      filter: parseJsonObject(props.filter, 'Filter') ?? {},
      limit: boundedNumber(props.limit, 50, 1, MAX_LIST_LIMIT),
      cursor: props.cursor,
    }))
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get a Pylon issue by ID or issue number.',
  requireAuth: true,
  props: {
    issueId: Property.ShortText({ displayName: 'Issue ID Or Number', required: true }),
  },
  async run(context) {
    const { issueId } = context.propsValue as { issueId: string }
    return pylonRequest(context.auth, `/issues/${encodeURIComponent(issueId)}`)
  },
})

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a Pylon support issue for an account or requester.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    bodyHtml: Property.LongText({ displayName: 'Body HTML', description: 'HTML body for the first issue message.', required: true }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: false }),
    requesterEmail: Property.ShortText({ displayName: 'Requester Email', required: false }),
    requesterName: Property.ShortText({ displayName: 'Requester Name', required: false }),
    requesterId: Property.ShortText({ displayName: 'Requester ID', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'Urgent', value: 'urgent' },
        { label: 'High', value: 'high' },
        { label: 'Medium', value: 'medium' },
        { label: 'Low', value: 'low' },
      ] },
    }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Array of Pylon custom field values.', required: false }),
    destinationMetadata: Property.Json({ displayName: 'Destination Metadata', description: 'Optional Pylon destination_metadata object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const customFields = parseJsonArray(props.customFields, 'Custom Fields')
    return pylonRequest(context.auth, '/issues', 'POST', compact({
      title: props.title,
      body_html: props.bodyHtml,
      account_id: props.accountId,
      requester_email: props.requesterEmail,
      requester_name: props.requesterName,
      requester_id: props.requesterId,
      priority: props.priority,
      team_id: props.teamId,
      tags: parseJsonArray(props.tags, 'Tags'),
      custom_fields: customFields,
      destination_metadata: parseJsonObject(props.destinationMetadata, 'Destination Metadata'),
    }))
  },
})

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update safe Pylon issue fields such as state, title, type, assignee, team, tags, and custom fields.',
  requireAuth: true,
  props: {
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    state: Property.ShortText({ displayName: 'State', description: 'new, waiting_on_you, waiting_on_customer, on_hold, closed, or a custom status slug.', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: { options: [
        { label: 'Conversation', value: 'conversation' },
        { label: 'Ticket', value: 'ticket' },
      ] },
    }),
    assigneeId: Property.ShortText({ displayName: 'Assignee ID', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    requesterId: Property.ShortText({ displayName: 'Requester ID', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Array of Pylon custom field values.', required: false }),
    customerPortalVisible: Property.Checkbox({ displayName: 'Customer Portal Visible', required: false }),
  },
  async run(context) {
    const { issueId, ...rest } = context.propsValue as JsonObject & { issueId: string }
    const body = compact({
      title: rest.title,
      state: rest.state,
      type: rest.type,
      assignee_id: rest.assigneeId,
      team_id: rest.teamId,
      requester_id: rest.requesterId,
      tags: parseJsonArray(rest.tags, 'Tags'),
      custom_fields: parseJsonArray(rest.customFields, 'Custom Fields'),
      customer_portal_visible: rest.customerPortalVisible,
    })
    if (Object.keys(body).length === 0) throw new Error('Provide at least one issue field to update.')
    return pylonRequest(context.auth, `/issues/${encodeURIComponent(issueId)}`, 'PATCH', body)
  },
})

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Pylon accounts with cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Pylon allows up to 999.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pylonRequest(context.auth, appendQuery('/accounts', {
      cursor: props.cursor,
      limit: boundedNumber(props.limit, 100, 1, 999),
    }))
  },
})

const createAccountAction = createAction({
  name: 'create_account',
  displayName: 'Create Account',
  description: 'Create a Pylon account with domains, tags, owner, and optional custom fields.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    accountType: Property.StaticDropdown({
      displayName: 'Account Type',
      required: false,
      defaultValue: 'customer',
      options: { options: [
        { label: 'Customer', value: 'customer' },
        { label: 'Internal', value: 'internal' },
        { label: 'Community', value: 'community' },
        { label: 'Partner', value: 'partner' },
      ] },
    }),
    domains: Property.Array({ displayName: 'Domains', description: 'Domain names without scheme.', required: false }),
    primaryDomain: Property.ShortText({ displayName: 'Primary Domain', required: false }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Array of Pylon custom field values.', required: false }),
    externalIds: Property.Json({ displayName: 'External IDs', description: 'Array of Pylon external IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pylonRequest(context.auth, '/accounts', 'POST', compact({
      name: props.name,
      account_type: props.accountType,
      domains: parseJsonArray(props.domains, 'Domains'),
      primary_domain: props.primaryDomain,
      owner_id: props.ownerId,
      tags: parseJsonArray(props.tags, 'Tags'),
      custom_fields: parseJsonArray(props.customFields, 'Custom Fields'),
      external_ids: parseJsonArray(props.externalIds, 'External IDs'),
    }))
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Pylon contacts with cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pylonRequest(context.auth, appendQuery('/contacts', {
      cursor: props.cursor,
      limit: boundedNumber(props.limit, 100, 1, 999),
    }))
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive a Pylon workflow webhook payload configured from Pylon Settings.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    event: 'issue_updated',
    issue: {
      id: 'issue_123',
      title: 'Example issue',
      state: 'waiting_on_you',
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const pylon = createPiece({
  displayName: 'Pylon',
  description: 'Automate Pylon support, account, contact, issue, and workflow webhook operations.',
  logoUrl: 'https://weavz.io/integrations/pylon.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Pylon API token generated by an admin in the Pylon dashboard.',
    required: true,
  }),
  actions: [
    getMeAction,
    listIssuesAction,
    searchIssuesAction,
    getIssueAction,
    createIssueAction,
    updateIssueAction,
    listAccountsAction,
    createAccountAction,
    listContactsAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
