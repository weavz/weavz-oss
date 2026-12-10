import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://api.cc.email/v3'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

export const constantContactAuth = PieceAuth.OAuth2({
  description: 'Connect a Constant Contact account with V3 API scopes for contacts and email campaigns.',
  authUrl: 'https://authz.constantcontact.com/oauth2/default/v1/authorize',
  tokenUrl: 'https://authz.constantcontact.com/oauth2/default/v1/token',
  required: true,
  scope: ['contact_data', 'campaign_data', 'account_read', 'offline_access'],
})

function appendQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length > 0) url.searchParams.set(key, value.join(','))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text.trim()) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function constantContactRequest(auth: unknown, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${oauthAccessToken(auth, 'Constant Contact OAuth access token')}`,
    Accept: 'application/json',
  }
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      ...headers,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).error_message ?? (data as Record<string, unknown>).message)
      : data
    throw new Error(`Constant Contact API error (${response.status}): ${String(detail ?? response.statusText)}`)
  }
  return data
}

function parseStringArray(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map(part => part.trim()).filter(Boolean)
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

const listContactsAction = createAction({
  auth: constantContactAuth,
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Constant Contact contacts with status, email, list, and cursor filters.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'For example active, deleted, not_set, pending_confirmation, temp_hold, or unsubscribed.', required: false }),
    listId: Property.ShortText({ displayName: 'List ID', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO-8601 timestamp.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      email?: string; status?: string; listId?: string; updatedAfter?: string; limit?: number; cursor?: string
    }
    return constantContactRequest(context.auth, '/contacts', {
      query: {
        email: props.email,
        status: props.status,
        lists: props.listId,
        updated_after: props.updatedAfter,
        limit: Math.min(Math.max(Number(props.limit ?? 50), 1), 500),
        cursor: props.cursor,
      },
    })
  },
})

const createContactAction = createAction({
  auth: constantContactAuth,
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Constant Contact contact and optionally assign list memberships.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    listIds: Property.LongText({ displayName: 'List IDs', description: 'Comma-separated list IDs.', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional array of { custom_field_id, value } objects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      email: string; firstName?: string; lastName?: string; listIds?: string; customFields?: unknown
    }
    return constantContactRequest(context.auth, '/contacts', {
      method: 'POST',
      body: {
        email_address: { address: props.email, permission_to_send: 'implicit' },
        first_name: props.firstName,
        last_name: props.lastName,
        list_memberships: parseStringArray(props.listIds, 'List IDs'),
        custom_fields: Array.isArray(props.customFields) ? props.customFields : undefined,
      },
    })
  },
})

const updateContactAction = createAction({
  auth: constantContactAuth,
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Patch an existing Constant Contact contact by contact ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    listIds: Property.LongText({ displayName: 'List IDs', description: 'Comma-separated replacement list memberships.', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional array of { custom_field_id, value } objects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      contactId: string; email?: string; firstName?: string; lastName?: string; listIds?: string; customFields?: unknown
    }
    return constantContactRequest(context.auth, `/contacts/${encodeURIComponent(props.contactId)}`, {
      method: 'PATCH',
      body: {
        ...(props.email ? { email_address: { address: props.email } } : {}),
        first_name: props.firstName,
        last_name: props.lastName,
        list_memberships: parseStringArray(props.listIds, 'List IDs'),
        custom_fields: Array.isArray(props.customFields) ? props.customFields : undefined,
      },
    })
  },
})

const deleteContactAction = createAction({
  auth: constantContactAuth,
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a Constant Contact contact by precise contact ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { contactId, confirmDelete } = context.propsValue as unknown as { contactId: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked to delete a contact.')
    return constantContactRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`, { method: 'DELETE' })
  },
})

const listContactListsAction = createAction({
  auth: constantContactAuth,
  name: 'list_contact_lists',
  displayName: 'List Contact Lists',
  description: 'List Constant Contact contact lists.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    includeMembershipCount: Property.Checkbox({ displayName: 'Include Membership Count', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; includeMembershipCount?: boolean }
    return constantContactRequest(context.auth, '/contact_lists', {
      query: { limit: Math.min(Math.max(Number(props.limit ?? 50), 1), 500), include_membership_count: props.includeMembershipCount === true },
    })
  },
})

const listEmailCampaignsAction = createAction({
  auth: constantContactAuth,
  name: 'list_email_campaigns',
  displayName: 'List Email Campaigns',
  description: 'List email campaigns associated with the Constant Contact account.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO-8601 timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; cursor?: string; updatedAfter?: string }
    return constantContactRequest(context.auth, '/emails', {
      query: { limit: Math.min(Math.max(Number(props.limit ?? 50), 1), 50), cursor: props.cursor, updated_after: props.updatedAfter },
    })
  },
})

const getEmailCampaignAction = createAction({
  auth: constantContactAuth,
  name: 'get_email_campaign',
  displayName: 'Get Email Campaign',
  description: 'Get one Constant Contact email campaign and its campaign activities.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as unknown as { campaignId: string }
    return constantContactRequest(context.auth, `/emails/${encodeURIComponent(campaignId)}`)
  },
})

const testSendCampaignActivityAction = createAction({
  auth: constantContactAuth,
  name: 'test_send_campaign_activity',
  displayName: 'Test Send Campaign Activity',
  description: 'Send a Constant Contact campaign activity test email to up to five recipients.',
  requireAuth: true,
  props: {
    campaignActivityId: Property.ShortText({ displayName: 'Campaign Activity ID', required: true }),
    emailAddresses: Property.LongText({ displayName: 'Email Addresses', description: 'Comma-separated recipient emails, maximum five.', required: true }),
    personalMessage: Property.LongText({ displayName: 'Personal Message', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { campaignActivityId: string; emailAddresses: string; personalMessage?: string }
    const emails = parseStringArray(props.emailAddresses, 'Email Addresses') ?? []
    if (emails.length === 0 || emails.length > 5) throw new Error('Provide between 1 and 5 email addresses.')
    return constantContactRequest(context.auth, `/emails/activities/${encodeURIComponent(props.campaignActivityId)}/tests`, {
      method: 'POST',
      body: {
        email_addresses: emails,
        personal_message: props.personalMessage,
      },
    })
  },
})

const getEmailCampaignStatsAction = createAction({
  auth: constantContactAuth,
  name: 'get_email_campaign_stats',
  displayName: 'Get Email Campaign Stats',
  description: 'Get campaign performance statistics for one or more Constant Contact email campaign IDs.',
  requireAuth: true,
  props: {
    campaignIds: Property.LongText({ displayName: 'Campaign IDs', description: 'Comma-separated campaign IDs.', required: true }),
  },
  async run(context) {
    const { campaignIds } = context.propsValue as unknown as { campaignIds: string }
    const ids = parseStringArray(campaignIds, 'Campaign IDs') ?? []
    if (ids.length === 0) throw new Error('At least one campaign ID is required.')
    const pathIds = ids.map((id) => encodeURIComponent(id)).join(',')
    return constantContactRequest(context.auth, `/reports/stats/email_campaigns/${pathIds}`)
  },
})

const newOrUpdatedContactTrigger = createTrigger({
  auth: constantContactAuth,
  name: 'new_or_updated_contact',
  displayName: 'New or Updated Contact',
  description: 'Polls Constant Contact contacts updated after the previous run.',
  type: TriggerStrategy.POLLING,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: false }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as unknown as { listId?: string }
    const data = await constantContactRequest(context.auth, '/contacts', {
      query: { updated_after: lastPoll, lists: props.listId, limit: 100 },
    }) as Record<string, unknown>
    await context.store.put('lastPoll', now)
    const contacts = Array.isArray(data.contacts) ? data.contacts : []
    return contacts.filter((contact: any) => contact.updated_at && new Date(contact.updated_at) > new Date(lastPoll))
  },
})

export const constantContact = createPiece({
  displayName: 'Constant Contact',
  description: 'Email marketing contacts, lists, campaign metadata, campaign stats, and test sends.',
  logoUrl: 'https://weavz.io/integrations/constant-contact.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: constantContactAuth,
  actions: [
    listContactsAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listContactListsAction,
    listEmailCampaignsAction,
    getEmailCampaignAction,
    testSendCampaignActivityAction,
    getEmailCampaignStatsAction,
  ],
  triggers: [newOrUpdatedContactTrigger],
})
