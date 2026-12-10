import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.getgo.com/G2W/rest/v2'

async function gotoRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`GoTo Webinar API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createWebinarAction = createAction({
  name: 'create_webinar',
  displayName: 'Create Webinar',
  description: 'Create a new webinar',
  requireAuth: true,
  props: {
    organizerKey: Property.ShortText({ displayName: 'Organizer Key', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO 8601 datetime', required: true }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO 8601 datetime', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'America/New_York' }),
  },
  async run(context) {
    const { organizerKey, subject, startTime, endTime, description, timeZone } = context.propsValue as unknown as {
      organizerKey: string; subject: string; startTime: string; endTime: string; description?: string; timeZone?: string
    }
    return gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/organizers/${organizerKey}/webinars`,
      'POST',
      {
        subject,
        description: description ?? '',
        times: [{ startTime, endTime }],
        timeZone: timeZone ?? 'America/New_York',
      },
    )
  },
})

const listWebinarsAction = createAction({
  name: 'list_webinars',
  displayName: 'List Webinars',
  description: 'List all webinars for an organizer',
  requireAuth: true,
  props: {
    organizerKey: Property.ShortText({ displayName: 'Organizer Key', required: true }),
  },
  async run(context) {
    const { organizerKey } = context.propsValue as unknown as { organizerKey: string }
    return gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/organizers/${organizerKey}/webinars`,
    )
  },
})

const listRegistrantsAction = createAction({
  name: 'list_registrants',
  displayName: 'List Registrants',
  description: 'List registrants for a webinar',
  requireAuth: true,
  props: {
    organizerKey: Property.ShortText({ displayName: 'Organizer Key', required: true }),
    webinarKey: Property.ShortText({ displayName: 'Webinar Key', required: true }),
  },
  async run(context) {
    const { organizerKey, webinarKey } = context.propsValue as unknown as { organizerKey: string; webinarKey: string }
    return gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/organizers/${organizerKey}/webinars/${webinarKey}/registrants`,
    )
  },
})

const getAttendeesAction = createAction({
  name: 'get_attendees',
  displayName: 'Get Attendees',
  description: 'Get attendees for a webinar',
  requireAuth: true,
  props: {
    organizerKey: Property.ShortText({ displayName: 'Organizer Key', required: true }),
    webinarKey: Property.ShortText({ displayName: 'Webinar Key', required: true }),
  },
  async run(context) {
    const { organizerKey, webinarKey } = context.propsValue as unknown as { organizerKey: string; webinarKey: string }
    return gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/organizers/${organizerKey}/webinars/${webinarKey}/attendees`,
    )
  },
})

const createRegistrantAction = createAction({
  name: 'create_registrant',
  displayName: 'Create Registrant',
  description: 'Register a person for a webinar',
  requireAuth: true,
  props: {
    organizerKey: Property.ShortText({ displayName: 'Organizer Key', required: true }),
    webinarKey: Property.ShortText({ displayName: 'Webinar Key', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
  },
  async run(context) {
    const { organizerKey, webinarKey, firstName, lastName, email } = context.propsValue as unknown as {
      organizerKey: string; webinarKey: string; firstName: string; lastName: string; email: string
    }
    return gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `/organizers/${organizerKey}/webinars/${webinarKey}/registrants`,
      'POST',
      { firstName, lastName, email },
    )
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the GoTo Webinar API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const { method, path, body, queryParams } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; queryParams?: Record<string, string>
    }
    const params = queryParams && Object.keys(queryParams).length > 0 ? '?' + new URLSearchParams(queryParams).toString() : ''
    return gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      `${path}${params}`, method, body ?? undefined,
    )
  },
})

// --- Triggers ---

const registrantAddedTrigger = createTrigger({
  name: 'registrant_added',
  displayName: 'Registrant Added',
  description: 'Triggers when a new registrant is added to a webinar',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    const res = await gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/webhooks', 'POST', {
        callbackUrl: context.webhookUrl,
        eventName: 'registrant.added',
        eventVersion: '1.0.0',
      },
    )
    await context.store.put('webhookId', (res as { webhookKey: string }).webhookKey)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await gotoRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/webhooks/${webhookId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const webinarEndedTrigger = createTrigger({
  name: 'webinar_ended',
  displayName: 'Webinar Ended',
  description: 'Triggers when a webinar ends',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    webinarKey: '123',
    subject: 'Demo',
  },
  async onEnable(context) {
    const res = await gotoRequest(
      (context.auth as unknown as { access_token: string }).access_token,
      '/webhooks', 'POST', {
        callbackUrl: context.webhookUrl,
        eventName: 'webinar.ended',
        eventVersion: '1.0.0',
      },
    )
    await context.store.put('webhookId', (res as { webhookKey: string }).webhookKey)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await gotoRequest(
          (context.auth as unknown as { access_token: string }).access_token,
          `/webhooks/${webhookId}`, 'DELETE',
        )
      } catch { /* ignore cleanup errors */ }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const gotoWebinar = createPiece({
  displayName: 'GoTo Webinar',
  description: 'Online webinar and virtual event platform for hosting and managing webinars',
  logoUrl: 'https://weavz.io/integrations/goto-webinar.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your GoTo Webinar account',
    required: true,
    authUrl: 'https://authentication.logmeininc.com/oauth/authorize',
    tokenUrl: 'https://authentication.logmeininc.com/oauth/token',
    scope: [],
  }),
  actions: [createWebinarAction, listWebinarsAction, listRegistrantsAction, getAttendeesAction, createRegistrantAction, customApiCallAction],
  triggers: [registrantAddedTrigger, webinarEndedTrigger],
})
