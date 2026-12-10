import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type IterableAuth = {
  dataCenter?: 'us' | 'eu'
  apiKey: string
}

function baseUrl(auth: IterableAuth): string {
  return auth.dataCenter === 'eu' ? 'https://api.eu.iterable.com/api' : 'https://api.iterable.com/api'
}

async function iterableRequest(auth: IterableAuth, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Iterable API path must start with /.')
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method,
    headers: {
      'Api-Key': auth.apiKey,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) throw new Error(`Iterable API error (${response.status}): ${text || response.statusText}`)
  return data
}

function qs(params: Record<string, unknown>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const value = search.toString()
  return value ? `?${value}` : ''
}

const iterableAuth = PieceAuth.CustomAuth({
  displayName: 'Iterable API Key',
  required: true,
  props: {
    dataCenter: Property.StaticDropdown({
      displayName: 'Data Center',
      required: true,
      defaultValue: 'us',
      options: { options: [{ label: 'US', value: 'us' }, { label: 'EU', value: 'eu' }] },
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Iterable project API key. Use a server-side key for write actions.',
      required: true,
    }),
  },
})

const upsertUserAction = createAction({
  name: 'upsert_user',
  displayName: 'Upsert User',
  description: 'Create or update an Iterable user profile.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    dataFields: Property.Json({ displayName: 'Data Fields', description: 'Profile fields to set.', required: false }),
    mergeNestedObjects: Property.Checkbox({ displayName: 'Merge Nested Objects', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return iterableRequest(context.auth as unknown as IterableAuth, '/users/update', 'POST', {
      email: props.email,
      userId: props.userId,
      dataFields: props.dataFields ?? {},
      mergeNestedObjects: props.mergeNestedObjects ?? true,
    })
  },
})

const getUserAction = createAction({
  name: 'get_user_by_email',
  displayName: 'Get User by Email',
  description: 'Retrieve an Iterable user profile by email.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as { email: string }
    return iterableRequest(context.auth as unknown as IterableAuth, `/users/getByEmail${qs({ email })}`)
  },
})

const deleteUserAction = createAction({
  name: 'delete_user',
  displayName: 'Delete User',
  description: 'Delete an Iterable user by email or user ID.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    preferUserId: Property.Checkbox({ displayName: 'Prefer User ID', required: false, defaultValue: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Required because this deletes a user profile.', required: true }),
  },
  async run(context) {
    const { email, userId, preferUserId, confirmDelete } = context.propsValue as Record<string, unknown>
    if (confirmDelete !== true) throw new Error('Set Confirm Delete to continue.')
    return iterableRequest(context.auth as unknown as IterableAuth, '/users/delete', 'POST', { email, userId, preferUserId })
  },
})

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Track a custom event for an Iterable user.',
  requireAuth: true,
  props: {
    eventName: Property.ShortText({ displayName: 'Event Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    id: Property.ShortText({ displayName: 'Event ID', required: false }),
    createdAt: Property.ShortText({ displayName: 'Created At', description: 'Optional timestamp in milliseconds since epoch.', required: false }),
    dataFields: Property.Json({ displayName: 'Data Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return iterableRequest(context.auth as unknown as IterableAuth, '/events/track', 'POST', props)
  },
})

const listListsAction = createAction({
  name: 'list_lists',
  displayName: 'List Lists',
  description: 'List Iterable static lists.',
  requireAuth: true,
  props: {},
  async run(context) {
    return iterableRequest(context.auth as unknown as IterableAuth, '/lists')
  },
})

const subscribeToListAction = createAction({
  name: 'subscribe_to_list',
  displayName: 'Subscribe to List',
  description: 'Add users to an Iterable list.',
  requireAuth: true,
  props: {
    listId: Property.Number({ displayName: 'List ID', required: true }),
    subscribers: Property.Json({ displayName: 'Subscribers', description: 'Array of subscriber objects with email or userId.', required: true }),
  },
  async run(context) {
    const { listId, subscribers } = context.propsValue as { listId: number; subscribers: unknown }
    return iterableRequest(context.auth as unknown as IterableAuth, '/lists/subscribe', 'POST', { listId, subscribers })
  },
})

const unsubscribeFromListAction = createAction({
  name: 'unsubscribe_from_list',
  displayName: 'Unsubscribe from List',
  description: 'Remove users from an Iterable list.',
  requireAuth: true,
  props: {
    listId: Property.Number({ displayName: 'List ID', required: true }),
    subscribers: Property.Json({ displayName: 'Subscribers', description: 'Array of subscriber objects with email or userId.', required: true }),
  },
  async run(context) {
    const { listId, subscribers } = context.propsValue as { listId: number; subscribers: unknown }
    return iterableRequest(context.auth as unknown as IterableAuth, '/lists/unsubscribe', 'POST', { listId, subscribers })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List Iterable campaigns.',
  requireAuth: true,
  props: {},
  async run(context) {
    return iterableRequest(context.auth as unknown as IterableAuth, '/campaigns')
  },
})

const sendTargetedEmailAction = createAction({
  name: 'send_targeted_email',
  displayName: 'Send Targeted Email',
  description: 'Send an existing Iterable campaign to one user.',
  requireAuth: true,
  props: {
    campaignId: Property.Number({ displayName: 'Campaign ID', required: true }),
    recipientEmail: Property.ShortText({ displayName: 'Recipient Email', required: false }),
    recipientUserId: Property.ShortText({ displayName: 'Recipient User ID', required: false }),
    dataFields: Property.Json({ displayName: 'Data Fields', required: false }),
    sendAt: Property.ShortText({ displayName: 'Send At', description: 'Optional scheduled timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return iterableRequest(context.auth as unknown as IterableAuth, '/email/target', 'POST', props)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Iterable API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /api, for example /users/getByEmail?email=a@example.com.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: unknown }
    return iterableRequest(context.auth as unknown as IterableAuth, path, method, body)
  },
})

export const iterable = createPiece({
  displayName: 'Iterable',
  description: 'Cross-channel customer engagement platform',
  logoUrl: 'https://weavz.io/integrations/iterable.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: iterableAuth,
  actions: [
    upsertUserAction,
    getUserAction,
    deleteUserAction,
    trackEventAction,
    listListsAction,
    subscribeToListAction,
    unsubscribeFromListAction,
    listCampaignsAction,
    sendTargetedEmailAction,
    customApiCallAction,
  ],
  triggers: [],
})
