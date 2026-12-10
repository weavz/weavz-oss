import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://a.klaviyo.com/api'
const REVISION = '2024-10-15'

async function klaviyoRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Klaviyo-API-Key ${apiKey}`,
      'Content-Type': 'application/json',
      'revision': REVISION,
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Klaviyo API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProfilesAction = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List all profiles (contacts)',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { pageSize } = context.propsValue as unknown as { pageSize?: number }
    return klaviyoRequest(context.auth as unknown as string, `/profiles/?page[size]=${pageSize ?? 20}`)
  },
})

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get a specific profile by ID',
  requireAuth: true,
  props: {
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
  },
  async run(context) {
    const { profileId } = context.propsValue as unknown as { profileId: string }
    return klaviyoRequest(context.auth as unknown as string, `/profiles/${profileId}/`)
  },
})

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Track a custom event for a profile',
  requireAuth: true,
  props: {
    metricName: Property.ShortText({ displayName: 'Metric Name', description: 'Name of the event (e.g., "Placed Order")', required: true }),
    email: Property.ShortText({ displayName: 'Email', description: 'Email of the profile', required: true }),
    properties: Property.Object({ displayName: 'Event Properties', required: false }),
    value: Property.Number({ displayName: 'Value', description: 'Monetary value of the event', required: false }),
  },
  async run(context) {
    const { metricName, email, properties, value } = context.propsValue as unknown as {
      metricName: string; email: string; properties?: Record<string, unknown>; value?: number
    }
    return klaviyoRequest(context.auth as unknown as string, '/events/', 'POST', {
      data: {
        type: 'event',
        attributes: {
          metric: { data: { type: 'metric', attributes: { name: metricName } } },
          profile: { data: { type: 'profile', attributes: { email } } },
          properties: properties ?? {},
          ...(value != null && { value }),
        },
      },
    })
  },
})

const listListsAction = createAction({
  name: 'list_lists',
  displayName: 'List Lists',
  description: 'List all lists',
  requireAuth: true,
  props: {},
  async run(context) {
    return klaviyoRequest(context.auth as unknown as string, '/lists/')
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List all campaigns',
  requireAuth: true,
  props: {
    filter: Property.ShortText({ displayName: 'Filter', description: 'Filter string (e.g., equals(messages.channel,\'email\'))', required: false }),
  },
  async run(context) {
    const { filter } = context.propsValue as unknown as { filter?: string }
    const params = filter ? `?filter=${encodeURIComponent(filter)}` : ''
    return klaviyoRequest(context.auth as unknown as string, `/campaigns/${params}`)
  },
})

export const klaviyo = createPiece({
  displayName: 'Klaviyo',
  description: 'Marketing automation platform for email and SMS',
  logoUrl: 'https://cdn.activepieces.com/pieces/klaviyo.png',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'Private API Key',
    description: 'Your Klaviyo private API key',
    required: true,
  }),
  actions: [listProfilesAction, getProfileAction, createEventAction, listListsAction, listCampaignsAction],
  triggers: [],
})
