import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type BrazeAuth = {
  restEndpoint: string
  apiKey: string
}

function normalizeBrazeEndpoint(restEndpoint: string): string {
  const url = new URL(restEndpoint)
  if (url.protocol !== 'https:') throw new Error('Braze REST endpoint must use HTTPS.')
  url.pathname = ''
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

function getAuth(auth: unknown): BrazeAuth & { baseUrl: string } {
  const value = auth as BrazeAuth
  if (!value?.restEndpoint || !value?.apiKey) throw new Error('Braze REST endpoint and API key are required.')
  return { ...value, baseUrl: normalizeBrazeEndpoint(value.restEndpoint) }
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

async function brazeRequest(auth: BrazeAuth, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const { baseUrl, apiKey } = getAuth(auth)
  if (!path.startsWith('/')) throw new Error('Braze API path must start with /.')
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) throw new Error(`Braze API error (${response.status}): ${text || response.statusText}`)
  return data
}

const brazeAuth = PieceAuth.CustomAuth({
  displayName: 'Braze REST API Key',
  required: true,
  props: {
    restEndpoint: Property.ShortText({
      displayName: 'REST Endpoint',
      description: 'Braze REST endpoint for your instance, for example https://rest.iad-01.braze.com.',
      required: true,
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'REST API Key',
      description: 'Braze REST API key with permissions for the actions you enable.',
      required: true,
    }),
  },
})

const trackUsersAction = createAction({
  name: 'track_users',
  displayName: 'Create or Update Users',
  description: 'Send user attributes, custom events, or purchases to Braze /users/track.',
  requireAuth: true,
  props: {
    attributes: Property.Json({ displayName: 'Attributes', description: 'Array of Braze user attribute objects.', required: false }),
    events: Property.Json({ displayName: 'Events', description: 'Array of Braze event objects.', required: false }),
    purchases: Property.Json({ displayName: 'Purchases', description: 'Array of Braze purchase objects.', required: false }),
  },
  async run(context) {
    const { attributes, events, purchases } = context.propsValue as { attributes?: unknown; events?: unknown; purchases?: unknown }
    return brazeRequest(context.auth as unknown as BrazeAuth, '/users/track', 'POST', {
      ...(attributes !== undefined ? { attributes } : {}),
      ...(events !== undefined ? { events } : {}),
      ...(purchases !== undefined ? { purchases } : {}),
    })
  },
})

const exportUsersAction = createAction({
  name: 'export_users_by_identifier',
  displayName: 'Export Users by Identifier',
  description: 'Retrieve Braze user profiles by external IDs, Braze IDs, aliases, emails, or phone numbers.',
  requireAuth: true,
  props: {
    externalIds: Property.Json({ displayName: 'External IDs', description: 'Array of external_id values.', required: false }),
    brazeIds: Property.Json({ displayName: 'Braze IDs', description: 'Array of braze_id values.', required: false }),
    userAliases: Property.Json({ displayName: 'User Aliases', description: 'Array of user alias objects.', required: false }),
    emailAddresses: Property.Json({ displayName: 'Email Addresses', description: 'Array of email addresses.', required: false }),
    phoneNumbers: Property.Json({ displayName: 'Phone Numbers', description: 'Array of phone numbers.', required: false }),
    fieldsToExport: Property.Json({ displayName: 'Fields to Export', description: 'Optional array of profile fields to return.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return brazeRequest(context.auth as unknown as BrazeAuth, '/users/export/ids', 'POST', {
      external_ids: props.externalIds,
      braze_ids: props.brazeIds,
      user_aliases: props.userAliases,
      email_address: props.emailAddresses,
      phone: props.phoneNumbers,
      fields_to_export: props.fieldsToExport,
    })
  },
})

const deleteUsersAction = createAction({
  name: 'delete_users',
  displayName: 'Delete Users',
  description: 'Delete Braze users by external IDs, Braze IDs, or user aliases.',
  requireAuth: true,
  props: {
    externalIds: Property.Json({ displayName: 'External IDs', description: 'Array of external_id values.', required: false }),
    brazeIds: Property.Json({ displayName: 'Braze IDs', description: 'Array of braze_id values.', required: false }),
    userAliases: Property.Json({ displayName: 'User Aliases', description: 'Array of user alias objects.', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Required because this permanently deletes user profiles.', required: true }),
  },
  async run(context) {
    const { externalIds, brazeIds, userAliases, confirmDelete } = context.propsValue as Record<string, unknown>
    if (confirmDelete !== true) throw new Error('Set Confirm Delete to continue.')
    return brazeRequest(context.auth as unknown as BrazeAuth, '/users/delete', 'POST', {
      external_ids: externalIds,
      braze_ids: brazeIds,
      user_aliases: userAliases,
    })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Braze campaigns.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
  },
  async run(context) {
    const { page, includeArchived, sortDirection } = context.propsValue as { page?: number; includeArchived?: boolean; sortDirection?: string }
    return brazeRequest(context.auth as unknown as BrazeAuth, `/campaigns/list${query({ page: page ?? 0, include_archived: includeArchived, sort_direction: sortDirection })}`)
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign_details',
  displayName: 'Get Campaign Details',
  description: 'Retrieve details for a Braze campaign.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as { campaignId: string }
    return brazeRequest(context.auth as unknown as BrazeAuth, `/campaigns/details${query({ campaign_id: campaignId })}`)
  },
})

const sendTriggeredCampaignAction = createAction({
  name: 'send_triggered_campaign',
  displayName: 'Send Triggered Campaign',
  description: 'Send an API-triggered Braze campaign to explicit recipients.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    recipients: Property.Json({ displayName: 'Recipients', description: 'Array of Braze recipient objects.', required: true }),
    triggerProperties: Property.Json({ displayName: 'Trigger Properties', required: false }),
    broadcast: Property.Checkbox({ displayName: 'Broadcast', description: 'Send to the campaign audience instead of explicit recipients.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { campaignId, recipients, triggerProperties, broadcast } = context.propsValue as Record<string, unknown>
    return brazeRequest(context.auth as unknown as BrazeAuth, '/campaigns/trigger/send', 'POST', {
      campaign_id: campaignId,
      recipients,
      trigger_properties: triggerProperties,
      broadcast,
    })
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List Braze segments.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    sortDirection: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] },
    }),
  },
  async run(context) {
    const { page, sortDirection } = context.propsValue as { page?: number; sortDirection?: string }
    return brazeRequest(context.auth as unknown as BrazeAuth, `/segments/list${query({ page: page ?? 0, sort_direction: sortDirection })}`)
  },
})

const getSegmentAction = createAction({
  name: 'get_segment_details',
  displayName: 'Get Segment Details',
  description: 'Retrieve details for a Braze segment.',
  requireAuth: true,
  props: {
    segmentId: Property.ShortText({ displayName: 'Segment ID', required: true }),
  },
  async run(context) {
    const { segmentId } = context.propsValue as { segmentId: string }
    return brazeRequest(context.auth as unknown as BrazeAuth, `/segments/details${query({ segment_id: segmentId })}`)
  },
})

const updateSubscriptionGroupStatusAction = createAction({
  name: 'update_subscription_group_status',
  displayName: 'Update Subscription Group Status',
  description: 'Update a user subscription group status in Braze.',
  requireAuth: true,
  props: {
    subscriptionGroupId: Property.ShortText({ displayName: 'Subscription Group ID', required: true }),
    subscriptionState: Property.StaticDropdown({
      displayName: 'Subscription State',
      required: true,
      options: { options: [{ label: 'Subscribed', value: 'subscribed' }, { label: 'Unsubscribed', value: 'unsubscribed' }] },
    }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return brazeRequest(context.auth as unknown as BrazeAuth, '/subscription/status/set', 'POST', {
      subscription_group_id: props.subscriptionGroupId,
      subscription_state: props.subscriptionState,
      external_id: props.externalId,
      email: props.email,
      phone: props.phone,
    })
  },
})

const changeEmailStatusAction = createAction({
  name: 'change_email_subscription_status',
  displayName: 'Change Email Subscription Status',
  description: 'Change the global email subscription status for a Braze email address.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    subscriptionState: Property.StaticDropdown({
      displayName: 'Subscription State',
      required: true,
      options: {
        options: [
          { label: 'Subscribed', value: 'subscribed' },
          { label: 'Unsubscribed', value: 'unsubscribed' },
          { label: 'Opted In', value: 'opted_in' },
        ],
      },
    }),
  },
  async run(context) {
    const { email, subscriptionState } = context.propsValue as { email: string; subscriptionState: string }
    return brazeRequest(context.auth as unknown as BrazeAuth, '/email/status', 'POST', { email, subscription_state: subscriptionState })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the configured Braze REST endpoint.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path starting with /, for example /campaigns/list.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: unknown }
    return brazeRequest(context.auth as unknown as BrazeAuth, path, method, body)
  },
})

export const braze = createPiece({
  displayName: 'Braze',
  description: 'Lifecycle marketing and customer engagement platform',
  logoUrl: 'https://weavz.io/integrations/braze.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: brazeAuth,
  actions: [
    trackUsersAction,
    exportUsersAction,
    deleteUsersAction,
    listCampaignsAction,
    getCampaignAction,
    sendTriggeredCampaignAction,
    listSegmentsAction,
    getSegmentAction,
    updateSubscriptionGroupStatusAction,
    changeEmailStatusAction,
    customApiCallAction,
  ],
  triggers: [],
})
