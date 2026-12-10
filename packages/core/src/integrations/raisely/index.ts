import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type RequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
}

const BASE_URL = 'https://api.raisely.com/v3'

const defaultWebhookEvents = [
  'donation.created',
  'donation.succeeded',
  'donation.updated',
  'donation.refunded',
  'donation.deleted',
  'profile.created',
  'profile.updated',
  'profile.deleted',
  'profile.totalUpdated',
  'subscription.created',
  'subscription.succeeded',
  'subscription.failed',
  'subscription.updated',
  'subscription.deleted',
  'user.created',
  'user.updated',
]

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) cleaned[key] = value
  }
  return cleaned
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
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

async function raiselyRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(auth, 'Raisely API token')}`,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Raisely API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const pagingProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

const privateProp = {
  private: Property.Checkbox({ displayName: 'Return Private Fields', required: false, defaultValue: true }),
}

function collectionQuery(props: JsonObject): JsonObject {
  return cleanObject({
    campaign: props.campaign,
    private: props.private,
    q: props.query,
    limit: props.limit,
    offset: props.offset,
    sort: props.sort,
    order: props.order,
  })
}

function jsonDataProp(displayName = 'Data', description = 'Provider-native JSON request body.') {
  return Property.Json({ displayName, description, required: true })
}

function resourceListAction(name: string, displayName: string, path: string, description: string, campaignRequired = false) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      campaign: Property.ShortText({ displayName: 'Campaign', description: 'Campaign UUID, path, or domain.', required: campaignRequired }),
      ...privateProp,
      query: Property.ShortText({ displayName: 'Search Query', required: false }),
      ...pagingProps,
      sort: Property.ShortText({ displayName: 'Sort', required: false }),
      order: Property.StaticDropdown({
        displayName: 'Order',
        required: false,
        options: { options: [
          { label: 'Ascending', value: 'asc' },
          { label: 'Descending', value: 'desc' },
        ] },
      }),
    },
    async run(context) {
      return raiselyRequest(context.auth, path, { query: collectionQuery(context.propsValue as JsonObject) })
    },
  })
}

function getAction(name: string, displayName: string, pathPrefix: string, idName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idName, required: true }),
      ...privateProp,
    },
    async run(context) {
      const props = context.propsValue as { id: string; private?: boolean }
      return raiselyRequest(context.auth, `${pathPrefix}/${encodeURIComponent(props.id)}`, { query: { private: props.private } })
    },
  })
}

function updateAction(name: string, displayName: string, pathPrefix: string, idName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idName, required: true }),
      data: jsonDataProp(),
    },
    async run(context) {
      const props = context.propsValue as { id: string; data: JsonObject }
      return raiselyRequest(context.auth, `${pathPrefix}/${encodeURIComponent(props.id)}`, { method: 'PATCH', body: props.data })
    },
  })
}

function deleteAction(name: string, displayName: string, pathPrefix: string, idName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: idName, required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string }
      return raiselyRequest(context.auth, `${pathPrefix}/${encodeURIComponent(props.id)}`, { method: 'DELETE' })
    },
  })
}

function postAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...propsDef,
      data: jsonDataProp(),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { data: JsonObject }
      return raiselyRequest(context.auth, path(props), { method: 'POST', body: props.data })
    },
  })
}

function nestedListAction(name: string, displayName: string, path: (props: JsonObject) => string, propsDef: Record<string, any>, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...propsDef,
      ...privateProp,
      ...pagingProps,
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return raiselyRequest(context.auth, path(props), { query: collectionQuery(props) })
    },
  })
}

const listCampaignsAction = resourceListAction('list_campaigns', 'List Campaigns', '/campaigns', 'List Raisely campaigns.', false)

const getCampaignAction = getAction('get_campaign', 'Get Campaign', '/campaigns', 'Campaign UUID, Path, or Domain', 'Get one Raisely campaign.')

const createCampaignAction = createAction({
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create or clone a Raisely campaign.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Campaign Data', 'Raisely campaign JSON body.'),
    ...privateProp,
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject; private?: boolean }
    return raiselyRequest(context.auth, '/campaigns', { method: 'POST', query: { private: props.private }, body: props.data })
  },
})

const updateCampaignAction = updateAction('update_campaign', 'Update Campaign', '/campaigns', 'Campaign UUID, Path, or Domain', 'Update a Raisely campaign.')
const deleteCampaignAction = deleteAction('delete_campaign', 'Delete Campaign', '/campaigns', 'Campaign UUID, Path, or Domain', 'Delete a Raisely campaign.')

const restoreCampaignAction = createAction({
  name: 'restore_campaign',
  displayName: 'Restore Campaign',
  description: 'Restore a deleted Raisely campaign.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign UUID, Path, or Domain', required: true }),
    data: Property.Json({ displayName: 'Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string; data?: JsonObject }
    return raiselyRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}/restore`, { method: 'POST', body: props.data ?? {} })
  },
})

const registerCampaignParticipantAction = postAction(
  'register_campaign_participant',
  'Register Campaign Participant',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/register`,
  { campaign: Property.ShortText({ displayName: 'Campaign UUID, Path, or Domain', required: true }) },
  'Register a user and create a fundraising profile, team membership, donation, or registration fee in one Raisely workflow.',
)

const listCampaignDonationsAction = nestedListAction(
  'list_campaign_donations',
  'List Campaign Donations',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/donations`,
  { campaign: Property.ShortText({ displayName: 'Campaign UUID, Path, or Domain', required: true }) },
  'List donations for one Raisely campaign.',
)

const listCampaignSubscriptionsAction = nestedListAction(
  'list_campaign_subscriptions',
  'List Campaign Subscriptions',
  (props) => `/campaigns/${encodeURIComponent(String(props.campaign))}/subscriptions`,
  { campaign: Property.ShortText({ displayName: 'Campaign UUID, Path, or Domain', required: true }) },
  'List recurring donation subscriptions for one Raisely campaign.',
)

const getCampaignProfileAction = createAction({
  name: 'get_campaign_profile',
  displayName: 'Get Campaign Profile',
  description: 'Get the top-level campaign profile for a Raisely campaign.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign UUID, Path, or Domain', required: true }),
    ...privateProp,
  },
  async run(context) {
    const props = context.propsValue as { campaign: string; private?: boolean }
    return raiselyRequest(context.auth, `/campaigns/${encodeURIComponent(props.campaign)}/profile`, { query: { private: props.private } })
  },
})

const listProfilesAction = resourceListAction('list_profiles', 'List Profiles', '/profiles', 'List fundraising profiles for a campaign.', true)
const getProfileAction = getAction('get_profile', 'Get Profile', '/profiles', 'Profile UUID or Path', 'Get one fundraising profile.')
const updateProfileAction = updateAction('update_profile', 'Update Profile', '/profiles', 'Profile UUID or Path', 'Update a fundraising profile.')
const archiveProfileAction = deleteAction('archive_profile', 'Archive Profile', '/profiles', 'Profile UUID or Path', 'Archive a fundraising profile.')

const joinProfileAction = createAction({
  name: 'join_profile',
  displayName: 'Join Profile To Team',
  description: 'Join a fundraising profile to a parent/team profile.',
  requireAuth: true,
  props: {
    profile: Property.ShortText({ displayName: 'Profile UUID or Path', required: true }),
    data: jsonDataProp('Join Data', 'Raisely profile join JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { profile: string; data: JsonObject }
    return raiselyRequest(context.auth, `/profiles/${encodeURIComponent(props.profile)}/join`, { method: 'PATCH', body: props.data })
  },
})

const leaveProfileAction = createAction({
  name: 'leave_profile_team',
  displayName: 'Leave Profile Team',
  description: 'Move a fundraising profile out of its team and back to the campaign profile.',
  requireAuth: true,
  props: {
    profile: Property.ShortText({ displayName: 'Profile UUID or Path', required: true }),
    data: Property.Json({ displayName: 'Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { profile: string; data?: JsonObject }
    return raiselyRequest(context.auth, `/profiles/${encodeURIComponent(props.profile)}/leave`, { method: 'PATCH', body: props.data ?? {} })
  },
})

const listProfileMembersAction = createAction({
  name: 'list_profile_members',
  displayName: 'List Profile Members',
  description: 'List members of a team fundraising profile.',
  requireAuth: true,
  props: {
    profile: Property.ShortText({ displayName: 'Profile UUID or Path', required: true }),
    campaign: Property.ShortText({ displayName: 'Campaign', required: false }),
    ...privateProp,
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { profile: string }
    return raiselyRequest(context.auth, `/profiles/${encodeURIComponent(props.profile)}/members`, { query: collectionQuery(props) })
  },
})

const addProfileMemberAction = postAction(
  'add_profile_member',
  'Add Profile Member',
  (props) => `/profiles/${encodeURIComponent(String(props.profile))}/members`,
  { profile: Property.ShortText({ displayName: 'Profile UUID or Path', required: true }) },
  'Create a member under a parent/team fundraising profile.',
)

const listProfileDonationsAction = nestedListAction(
  'list_profile_donations',
  'List Profile Donations',
  (props) => `/profiles/${encodeURIComponent(String(props.profile))}/donations`,
  { profile: Property.ShortText({ displayName: 'Profile UUID or Path', required: true }) },
  'List donations for one Raisely fundraising profile.',
)

const listProfilePostsAction = nestedListAction(
  'list_profile_posts',
  'List Profile Posts',
  (props) => `/profiles/${encodeURIComponent(String(props.profile))}/posts`,
  { profile: Property.ShortText({ displayName: 'Profile UUID or Path', required: true }) },
  'List posts for one Raisely fundraising profile.',
)

const listDonationsAction = resourceListAction('list_donations', 'List Donations', '/donations', 'List donations with explicit pagination.', false)
const getDonationAction = getAction('get_donation', 'Get Donation', '/donations', 'Donation UUID', 'Get one donation.')

const createDonationAction = createAction({
  name: 'create_offline_donation',
  displayName: 'Create Offline Donation',
  description: 'Record an offline donation processed outside Raisely.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Donation Data', 'Raisely donation JSON body. Offline donations are recorded with provider-native fields.'),
    ...privateProp,
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject; private?: boolean }
    return raiselyRequest(context.auth, '/donations', { method: 'POST', query: { private: props.private }, body: props.data })
  },
})

const updateDonationAction = updateAction('update_donation', 'Update Donation', '/donations', 'Donation UUID', 'Update a Raisely donation.')
const deleteDonationAction = deleteAction('delete_offline_donation', 'Delete Offline Donation', '/donations', 'Donation UUID', 'Delete an offline Raisely donation.')

const moveDonationAction = createAction({
  name: 'move_donation',
  displayName: 'Move Donation',
  description: 'Move a donation to a different profile, including across campaigns when supported by Raisely.',
  requireAuth: true,
  props: {
    donationUuid: Property.ShortText({ displayName: 'Donation UUID', required: true }),
    data: jsonDataProp('Move Data', 'Raisely donation move JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { donationUuid: string; data: JsonObject }
    return raiselyRequest(context.auth, `/donations/${encodeURIComponent(props.donationUuid)}/move`, { method: 'PATCH', body: props.data })
  },
})

const matchDonationAction = postAction(
  'match_donation',
  'Match Donation',
  (props) => `/donations/${encodeURIComponent(String(props.donationUuid))}/match`,
  { donationUuid: Property.ShortText({ displayName: 'Donation UUID', required: true }) },
  'Match a donation using a Raisely matched-giving configuration.',
)

const listDonationReceiptsAction = nestedListAction(
  'list_donation_receipts',
  'List Donation Receipts',
  (props) => `/donations/${encodeURIComponent(String(props.donationUuid))}/receipts`,
  { donationUuid: Property.ShortText({ displayName: 'Donation UUID', required: true }) },
  'List receipts attached to a Raisely donation.',
)

const resendDonationReceiptAction = createAction({
  name: 'resend_donation_receipt',
  displayName: 'Resend Donation Receipt',
  description: 'Send or re-send a Raisely donation receipt. Raisely voids the previous receipt when one already exists.',
  requireAuth: true,
  props: {
    donationUuid: Property.ShortText({ displayName: 'Donation UUID', required: true }),
    email: Property.ShortText({ displayName: 'Alternate Email', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { donationUuid: string; email?: string }
    return raiselyRequest(context.auth, `/donations/${encodeURIComponent(props.donationUuid)}/resend`, {
      method: 'POST',
      body: cleanObject({ email: props.email }),
    })
  },
})

const listSubscriptionsAction = resourceListAction('list_subscriptions', 'List Subscriptions', '/subscriptions', 'List recurring donation subscriptions.', false)
const getSubscriptionAction = getAction('get_subscription', 'Get Subscription', '/subscriptions', 'Subscription UUID', 'Get one recurring donation subscription.')
const updateSubscriptionAction = updateAction('update_subscription', 'Update Subscription', '/subscriptions', 'Subscription UUID', 'Update a recurring donation subscription.')

const createSubscriptionAction = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a recurring donation subscription in Raisely using provider-native JSON fields.',
  requireAuth: true,
  props: {
    data: jsonDataProp('Subscription Data', 'Raisely subscription JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { data: JsonObject }
    return raiselyRequest(context.auth, '/subscriptions', { method: 'POST', body: props.data })
  },
})

const listSubscriptionDonationsAction = createAction({
  name: 'list_subscription_donations',
  displayName: 'List Subscription Donations',
  description: 'List donations for a recurring donation subscription.',
  requireAuth: true,
  props: {
    subscriptionUuid: Property.ShortText({ displayName: 'Subscription UUID', required: true }),
    ...privateProp,
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { subscriptionUuid: string }
    return raiselyRequest(context.auth, `/subscriptions/${encodeURIComponent(props.subscriptionUuid)}/donations`, { query: collectionQuery(props) })
  },
})

const listUsersAction = resourceListAction('list_users', 'List Users', '/users', 'List Raisely users/donors.', false)
const createUserAction = postAction('create_user', 'Create User', () => '/users', {}, 'Create a Raisely user/donor record.')

const upsertUserAction = createAction({
  name: 'upsert_user',
  displayName: 'Upsert User',
  description: 'Upsert a Raisely user record, optionally tagging and creating an interaction.',
  requireAuth: true,
  props: {
    campaign: Property.ShortText({ displayName: 'Campaign UUID', required: true }),
    data: jsonDataProp('User Data', 'Raisely user upsert JSON body.'),
  },
  async run(context) {
    const props = context.propsValue as { campaign: string; data: JsonObject }
    return raiselyRequest(context.auth, '/users/upsert', { method: 'POST', query: { campaign: props.campaign }, body: props.data })
  },
})

const requestMagicLinkAction = postAction(
  'request_user_magic_link',
  'Request User Magic Link',
  () => '/users/magic-link',
  {},
  'Request a passwordless login email for an existing Raisely user.',
)

const signupUserAction = postAction(
  'signup_user',
  'Sign Up User',
  () => '/signup',
  {},
  'Sign up a user to a Raisely campaign. Existing users may receive an account confirmation email.',
)

const checkUserAction = postAction(
  'check_user',
  'Check User',
  () => '/check-user',
  {},
  'Check whether a user is already registered to a campaign with a specific email address.',
)

const listUserDonationsAction = nestedListAction(
  'list_user_donations',
  'List User Donations',
  (props) => `/users/${encodeURIComponent(String(props.userUuid))}/donations`,
  { userUuid: Property.ShortText({ displayName: 'User UUID', required: true }) },
  'List donations for one Raisely user.',
)

const listUserProfilesAction = nestedListAction(
  'list_user_profiles',
  'List User Profiles',
  (props) => `/users/${encodeURIComponent(String(props.userUuid))}/profiles`,
  { userUuid: Property.ShortText({ displayName: 'User UUID', required: true }) },
  'List fundraising profiles owned by one Raisely user.',
)

const listUserSubscriptionsAction = nestedListAction(
  'list_user_subscriptions',
  'List User Subscriptions',
  (props) => `/users/${encodeURIComponent(String(props.userUuid))}/subscriptions`,
  { userUuid: Property.ShortText({ displayName: 'User UUID', required: true }) },
  'List recurring donation subscriptions for one Raisely user.',
)

const listOrdersAction = resourceListAction('list_orders', 'List Orders', '/orders', 'List orders in a Raisely campaign.', true)
const getOrderAction = getAction('get_order', 'Get Order', '/orders', 'Order UUID', 'Get one Raisely order.')

const resendOrderReceiptAction = createAction({
  name: 'resend_order_receipt',
  displayName: 'Resend Order Receipt',
  description: 'Resend a Raisely order receipt.',
  requireAuth: true,
  props: {
    orderUuid: Property.ShortText({ displayName: 'Order UUID', required: true }),
    data: Property.Json({ displayName: 'Data', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { orderUuid: string; data?: JsonObject }
    return raiselyRequest(context.auth, `/orders/${encodeURIComponent(props.orderUuid)}/resend`, { method: 'POST', body: props.data ?? {} })
  },
})

const listPostsAction = resourceListAction('list_posts', 'List Posts', '/posts', 'List Raisely posts.', false)
const getPostAction = getAction('get_post', 'Get Post', '/posts', 'Post UUID or Path', 'Get one Raisely post.')
const createPostAction = postAction('create_post', 'Create Post', () => '/posts', {}, 'Create a Raisely post.')
const updatePostAction = updateAction('update_post', 'Update Post', '/posts', 'Post UUID or Path', 'Update a Raisely post.')
const deletePostAction = deleteAction('delete_post', 'Delete Post', '/posts', 'Post UUID or Path', 'Delete a Raisely post.')

const createInteractionAction = postAction('create_interaction', 'Create Interaction', () => '/interactions', {}, 'Create a Raisely custom interaction.')
const updateInteractionAction = updateAction('update_interaction', 'Update Interaction', '/interactions', 'Interaction UUID', 'Update a Raisely custom interaction.')
const deleteInteractionAction = deleteAction('delete_interaction', 'Delete Interaction', '/interactions', 'Interaction UUID', 'Delete a Raisely custom interaction.')

const listPromoCodesAction = resourceListAction('list_promo_codes', 'List Promo Codes', '/promo_codes', 'List Raisely promo codes for a campaign.', true)
const createPromoCodeAction = postAction('create_promo_code', 'Create Promo Code', () => '/promo_codes', {}, 'Create a Raisely promo code.')

const listWebhooksAction = resourceListAction('list_webhooks', 'List Webhooks', '/webhooks', 'List Raisely webhooks.', false)
const getWebhookAction = getAction('get_webhook', 'Get Webhook', '/webhooks', 'Webhook UUID', 'Get one Raisely webhook.')
const updateWebhookAction = updateAction('update_webhook', 'Update Webhook', '/webhooks', 'Webhook UUID', 'Update a Raisely webhook.')
const deleteWebhookAction = deleteAction('delete_webhook', 'Delete Webhook', '/webhooks', 'Webhook UUID', 'Delete a Raisely webhook.')

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Raisely webhook subscription.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', description: `Examples: ${defaultWebhookEvents.join(', ')}.`, required: true }),
    campaignUuid: Property.ShortText({ displayName: 'Campaign UUID', required: false }),
    secret: Property.ShortText({ displayName: 'Shared Secret', description: 'Optional shared secret Raisely sends for validation/authorization.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional Raisely webhook fields using API field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { url: string; events: string[]; campaignUuid?: string; secret?: string; additionalFields?: JsonObject }
    return raiselyRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: cleanObject({
        ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
        url: props.url,
        events: props.events,
        campaignUuid: props.campaignUuid,
        secret: props.secret,
      }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Raisely webhook payloads. The trigger can create a Raisely webhook subscription on enable.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    createSubscription: Property.Checkbox({ displayName: 'Create Subscription', description: 'Create a Raisely webhook using this trigger URL on enable.', required: false, defaultValue: false }),
    events: Property.Array({ displayName: 'Events', description: `Used when Create Subscription is enabled. Examples: ${defaultWebhookEvents.join(', ')}.`, required: false }),
    campaignUuid: Property.ShortText({ displayName: 'Campaign UUID', required: false }),
    secret: Property.ShortText({ displayName: 'Shared Secret', description: 'Optional Raisely shared secret for webhook setup. Raisely does not use a raw-body HMAC model here.', required: false }),
  },
  sampleData: { secret: '', data: { type: 'donation.created', uuid: '79d37040-c333-11e7-8f3c-c766ac08c846' } },
  async onEnable(context) {
    const props = context.propsValue as { createSubscription?: boolean; events?: string[]; campaignUuid?: string; secret?: string }
    if (!props.createSubscription) return
    const response = await raiselyRequest(context.auth, '/webhooks', {
      method: 'POST',
      body: cleanObject({
        url: context.webhookUrl,
        events: props.events && props.events.length > 0 ? props.events : ['donation.created', 'donation.succeeded'],
        campaignUuid: props.campaignUuid,
        secret: props.secret,
      }),
    })
    if (isRecord(response) && hasValue(response.uuid)) await context.store.put('webhookUuid', String(response.uuid))
  },
  async onDisable(context) {
    const webhookUuid = await context.store.get('webhookUuid')
    if (typeof webhookUuid === 'string' && webhookUuid) {
      await raiselyRequest(context.auth, `/webhooks/${encodeURIComponent(webhookUuid)}`, { method: 'DELETE' })
    }
    await context.store.delete('webhookUuid')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const raisely = createPiece({
  displayName: 'Raisely',
  description: 'Fundraising campaigns, donor profiles, donations, recurring giving, receipts, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/raisely.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Raisely API token from Settings > API & Webhooks.',
    required: true,
  }),
  actions: [
    listCampaignsAction,
    getCampaignAction,
    createCampaignAction,
    updateCampaignAction,
    deleteCampaignAction,
    restoreCampaignAction,
    registerCampaignParticipantAction,
    listCampaignDonationsAction,
    listCampaignSubscriptionsAction,
    getCampaignProfileAction,
    listProfilesAction,
    getProfileAction,
    updateProfileAction,
    archiveProfileAction,
    joinProfileAction,
    leaveProfileAction,
    listProfileMembersAction,
    addProfileMemberAction,
    listProfileDonationsAction,
    listProfilePostsAction,
    listDonationsAction,
    getDonationAction,
    createDonationAction,
    updateDonationAction,
    deleteDonationAction,
    moveDonationAction,
    matchDonationAction,
    listDonationReceiptsAction,
    resendDonationReceiptAction,
    listSubscriptionsAction,
    getSubscriptionAction,
    createSubscriptionAction,
    updateSubscriptionAction,
    listSubscriptionDonationsAction,
    listUsersAction,
    createUserAction,
    upsertUserAction,
    requestMagicLinkAction,
    signupUserAction,
    checkUserAction,
    listUserDonationsAction,
    listUserProfilesAction,
    listUserSubscriptionsAction,
    listOrdersAction,
    getOrderAction,
    resendOrderReceiptAction,
    listPostsAction,
    getPostAction,
    createPostAction,
    updatePostAction,
    deletePostAction,
    createInteractionAction,
    updateInteractionAction,
    deleteInteractionAction,
    listPromoCodesAction,
    createPromoCodeAction,
    listWebhooksAction,
    getWebhookAction,
    createWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
