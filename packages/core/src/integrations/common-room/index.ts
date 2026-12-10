import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.commonroom.io/community/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(input: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (hasValue(value)) output[key] = value
  }
  return output
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function commonRoomRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Common Room API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function token(context: { auth: unknown }): string {
  return secretTextValue(context.auth, 'Common Room API token')
}

const getTokenStatusAction = createAction({
  name: 'get_token_status',
  displayName: 'Get Token Status',
  description: 'Return status information for the Common Room API token and room.',
  requireAuth: true,
  props: {},
  async run(context) {
    return commonRoomRequest(token(context), '/api-token-status')
  },
})

const addOrUpdateContactAction = createAction({
  name: 'add_or_update_contact',
  displayName: 'Add Or Update Contact',
  description: 'Add or update a Common Room contact in an API destination source.',
  requireAuth: true,
  props: {
    destinationSourceId: Property.Number({ displayName: 'Destination Source ID', required: true }),
    id: Property.ShortText({ displayName: 'External Contact ID', required: true }),
    fullName: Property.ShortText({ displayName: 'Full Name', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    linkedin: Property.ShortText({ displayName: 'LinkedIn Handle Or URL', required: false }),
    twitter: Property.ShortText({ displayName: 'Twitter/X Handle', required: false }),
    github: Property.ShortText({ displayName: 'GitHub Handle', required: false }),
    organization: Property.ShortText({ displayName: 'Organization', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', required: false }),
  },
  async run(context) {
    const { destinationSourceId, ...rest } = context.propsValue as unknown as JsonObject & { destinationSourceId: number }
    return commonRoomRequest(token(context), `/source/${encodeURIComponent(String(destinationSourceId))}/user`, 'POST', cleanObject(rest))
  },
})

const getContactByEmailAction = createAction({
  name: 'get_contact_by_email',
  displayName: 'Get Contact By Email',
  description: 'Get a Common Room contact by email address.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as unknown as { email: string }
    return commonRoomRequest(token(context), `/user/${encodeURIComponent(email)}`)
  },
})

const anonymizeContactAction = createAction({
  name: 'anonymize_contact',
  displayName: 'Anonymize Contact',
  description: 'Queue Common Room right-to-be-forgotten anonymization for a contact by email.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as unknown as { email: string }
    return commonRoomRequest(token(context), `/user/${encodeURIComponent(email)}`, 'DELETE')
  },
})

const addOrUpdateActivityAction = createAction({
  name: 'add_or_update_activity',
  displayName: 'Add Or Update Activity',
  description: 'Add or update an activity in a Common Room API destination source.',
  requireAuth: true,
  props: {
    destinationSourceId: Property.Number({ displayName: 'Destination Source ID', required: true }),
    activity: Property.Json({ displayName: 'Activity', description: 'Common Room ApiActivity request body.', required: true }),
  },
  async run(context) {
    const { destinationSourceId, activity } = context.propsValue as unknown as { destinationSourceId: number; activity: JsonObject }
    return commonRoomRequest(token(context), `/source/${encodeURIComponent(String(destinationSourceId))}/activity`, 'POST', activity)
  },
})

const getActivityTypesAction = createAction({
  name: 'get_activity_types',
  displayName: 'Get Activity Types',
  description: 'List Common Room activity types supported by the room.',
  requireAuth: true,
  props: {},
  async run(context) {
    return commonRoomRequest(token(context), '/activityTypes')
  },
})

const listSegmentsAction = createAction({
  name: 'list_segments',
  displayName: 'List Segments',
  description: 'List Common Room segments in the room.',
  requireAuth: true,
  props: {},
  async run(context) {
    return commonRoomRequest(token(context), '/segments')
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Common Room user-defined tags.',
  requireAuth: true,
  props: {},
  async run(context) {
    return commonRoomRequest(token(context), '/tags')
  },
})

const createTagAction = createAction({
  name: 'create_tag',
  displayName: 'Create Tag',
  description: 'Create a Common Room tag or return the existing matching tag.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    return commonRoomRequest(token(context), '/tags', 'POST', cleanObject(context.propsValue as unknown as JsonObject))
  },
})

const deleteTagAction = createAction({
  name: 'delete_tag',
  displayName: 'Delete Tag',
  description: 'Delete a Common Room tag by ID. This removes the tag wherever it is used.',
  requireAuth: true,
  props: {
    tagId: Property.ShortText({ displayName: 'Tag ID', required: true }),
  },
  async run(context) {
    const { tagId } = context.propsValue as unknown as { tagId: string }
    return commonRoomRequest(token(context), `/tags/${encodeURIComponent(tagId)}`, 'DELETE')
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Common Room workflow webhook payloads for contacts, organizations, and activities.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {},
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

export const commonRoom = createPiece({
  displayName: 'Common Room',
  description: 'GTM intelligence API for adding contacts, activities, segments, tags, and receiving Common Room workflow webhooks.',
  logoUrl: 'https://weavz.io/integrations/common-room.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Common Room API token from Settings > API tokens.',
    required: true,
  }),
  actions: [
    getTokenStatusAction,
    addOrUpdateContactAction,
    getContactByEmailAction,
    anonymizeContactAction,
    addOrUpdateActivityAction,
    getActivityTypesAction,
    listSegmentsAction,
    listTagsAction,
    createTagAction,
    deleteTagAction,
  ],
  triggers: [webhookEventTrigger],
})
