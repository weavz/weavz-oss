import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type OrttoAuth = {
  region?: 'default' | 'au' | 'eu'
  apiKey: string
}

function orttoBaseUrl(auth: OrttoAuth): string {
  if (auth.region === 'au') return 'https://api.au.ap3api.com'
  if (auth.region === 'eu') return 'https://api.eu.ap3api.com'
  return 'https://api.ap3api.com'
}

async function orttoRequest(auth: OrttoAuth, path: string, method = 'POST', body?: unknown): Promise<unknown> {
  if (!path.startsWith('/v1/')) throw new Error('Ortto API path must start with /v1/.')
  const response = await fetch(`${orttoBaseUrl(auth)}${path}`, {
    method,
    headers: {
      'X-API-Key': auth.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) throw new Error(`Ortto API error (${response.status}): ${text || response.statusText}`)
  return data
}

const orttoAuth = PieceAuth.CustomAuth({
  displayName: 'Ortto API Key',
  required: true,
  props: {
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: true,
      defaultValue: 'default',
      options: {
        options: [
          { label: 'Default', value: 'default' },
          { label: 'Australia', value: 'au' },
          { label: 'Europe', value: 'eu' },
        ],
      },
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'Private API Key',
      description: 'Ortto custom API key.',
      required: true,
    }),
  },
})

const mergePeopleAction = createAction({
  name: 'merge_people',
  displayName: 'Create or Update People',
  description: 'Create or update people in Ortto.',
  requireAuth: true,
  props: {
    people: Property.Json({ displayName: 'People', description: 'Array of Ortto person objects.', required: true }),
    mergeBy: Property.Json({ displayName: 'Merge By', description: 'Optional Ortto merge_by object.', required: false }),
    mergeStrategy: Property.Number({ displayName: 'Merge Strategy', description: 'Optional Ortto merge strategy number.', required: false }),
    findStrategy: Property.Number({ displayName: 'Find Strategy', description: 'Optional Ortto find strategy number.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/person/merge', 'POST', {
      people: props.people,
      merge_by: props.mergeBy,
      merge_strategy: props.mergeStrategy,
      find_strategy: props.findStrategy,
    })
  },
})

const getPeopleAction = createAction({
  name: 'get_people',
  displayName: 'Get People',
  description: 'Retrieve people from Ortto by filter or audience criteria.',
  requireAuth: true,
  props: {
    filter: Property.Json({ displayName: 'Filter', description: 'Ortto filter object.', required: false }),
    fields: Property.Json({ displayName: 'Fields', description: 'Array of field IDs to return.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    sortByFieldId: Property.ShortText({ displayName: 'Sort Field ID', required: false }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/person/get', 'POST', {
      filter: props.filter,
      fields: props.fields,
      limit: props.limit ?? 100,
      offset: props.offset ?? 0,
      sort_by_field_id: props.sortByFieldId,
      sort_order: props.sortOrder,
    })
  },
})

const getSubscriptionsAction = createAction({
  name: 'get_person_subscriptions',
  displayName: 'Get Person Subscriptions',
  description: 'Retrieve subscription statuses for people in Ortto.',
  requireAuth: true,
  props: {
    people: Property.Json({ displayName: 'People', description: 'Array of person identifiers.', required: true }),
  },
  async run(context) {
    const { people } = context.propsValue as { people: unknown }
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/person/subscriptions', 'POST', { people })
  },
})

const archivePeopleAction = createAction({
  name: 'archive_people',
  displayName: 'Archive People',
  description: 'Archive people in Ortto.',
  requireAuth: true,
  props: {
    people: Property.Json({ displayName: 'People', description: 'Array of person identifiers.', required: true }),
    confirmArchive: Property.Checkbox({ displayName: 'Confirm Archive', required: true }),
  },
  async run(context) {
    const { people, confirmArchive } = context.propsValue as { people: unknown; confirmArchive: boolean }
    if (confirmArchive !== true) throw new Error('Set Confirm Archive to continue.')
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/person/archive', 'POST', { people })
  },
})

const deletePeopleAction = createAction({
  name: 'delete_people',
  displayName: 'Delete People',
  description: 'Delete people from Ortto.',
  requireAuth: true,
  props: {
    people: Property.Json({ displayName: 'People', description: 'Array of person identifiers.', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true }),
  },
  async run(context) {
    const { people, confirmDelete } = context.propsValue as { people: unknown; confirmDelete: boolean }
    if (confirmDelete !== true) throw new Error('Set Confirm Delete to continue.')
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/person/delete', 'POST', { people })
  },
})

const createActivitiesAction = createAction({
  name: 'create_activities',
  displayName: 'Create Activities',
  description: 'Create custom activity events in Ortto.',
  requireAuth: true,
  props: {
    activities: Property.Json({ displayName: 'Activities', description: 'Array of activity event objects.', required: true }),
    mergeBy: Property.Json({ displayName: 'Merge By', required: false }),
  },
  async run(context) {
    const { activities, mergeBy } = context.propsValue as { activities: unknown; mergeBy?: unknown }
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/activities/create', 'POST', { activities, merge_by: mergeBy })
  },
})

const getAudiencesAction = createAction({
  name: 'get_audiences',
  displayName: 'Get Audiences',
  description: 'Retrieve Ortto audience information.',
  requireAuth: true,
  props: {
    audienceIds: Property.Json({ displayName: 'Audience IDs', description: 'Optional array of audience IDs.', required: false }),
  },
  async run(context) {
    const { audienceIds } = context.propsValue as { audienceIds?: unknown }
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/audiences/get', 'POST', { audience_ids: audienceIds })
  },
})

const subscribeToAudienceAction = createAction({
  name: 'subscribe_to_audience',
  displayName: 'Subscribe to Audience',
  description: 'Subscribe people to an Ortto audience.',
  requireAuth: true,
  props: {
    audienceId: Property.ShortText({ displayName: 'Audience ID', required: true }),
    people: Property.Json({ displayName: 'People', description: 'Array of person identifiers.', required: true }),
  },
  async run(context) {
    const { audienceId, people } = context.propsValue as { audienceId: string; people: unknown }
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/audience/subscribe', 'POST', { audience_id: audienceId, people })
  },
})

const getCampaignCalendarAction = createAction({
  name: 'get_campaign_calendar',
  displayName: 'Get Campaign Calendar',
  description: 'Retrieve Ortto campaigns sent in a time period.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO date/time.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO date/time.', required: true }),
  },
  async run(context) {
    const { startDate, endDate } = context.propsValue as { startDate: string; endDate: string }
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/campaign/calendar', 'POST', { start: startDate, end: endDate })
  },
})

const getTagsAction = createAction({
  name: 'get_tags',
  displayName: 'Get Tags',
  description: 'Retrieve Ortto tags.',
  requireAuth: true,
  props: {},
  async run(context) {
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/tags/get', 'POST', {})
  },
})

const sendTransactionalEmailAction = createAction({
  name: 'send_transactional_email',
  displayName: 'Send Transactional Email',
  description: 'Send an Ortto transactional email.',
  requireAuth: true,
  props: {
    assetId: Property.ShortText({ displayName: 'Asset ID', required: true }),
    email: Property.ShortText({ displayName: 'Recipient Email', required: true }),
    data: Property.Json({ displayName: 'Data', description: 'Template data object.', required: false }),
  },
  async run(context) {
    const { assetId, email, data } = context.propsValue as { assetId: string; email: string; data?: unknown }
    return orttoRequest(context.auth as unknown as OrttoAuth, '/v1/transactional/send', 'POST', { asset_id: assetId, email, data })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Ortto API.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Path starting with /v1/.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { path, body } = context.propsValue as { path: string; body?: unknown }
    return orttoRequest(context.auth as unknown as OrttoAuth, path, 'POST', body ?? {})
  },
})

export const ortto = createPiece({
  displayName: 'Ortto',
  description: 'Customer data and journey marketing automation platform',
  logoUrl: 'https://weavz.io/integrations/ortto.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.SALES_AND_CRM],
  auth: orttoAuth,
  actions: [
    mergePeopleAction,
    getPeopleAction,
    getSubscriptionsAction,
    archivePeopleAction,
    deletePeopleAction,
    createActivitiesAction,
    getAudiencesAction,
    subscribeToAudienceAction,
    getCampaignCalendarAction,
    getTagsAction,
    sendTransactionalEmailAction,
    customApiCallAction,
  ],
  triggers: [],
})
