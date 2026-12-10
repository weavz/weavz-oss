import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  appendQuery,
  baselineState,
  changedItems,
  customAuth,
  JsonObject,
  jsonBodyProp,
  pageLimitProps,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

type TeamUpAuth = {
  token: string
  requestMode?: string
  providerId?: string
}

const BASE_URL = 'https://goteamup.com/api/v2'

function auth(authInput: unknown): TeamUpAuth {
  const props = customAuth<TeamUpAuth>(authInput, 'TeamUp authentication')
  return {
    token: requiredString(props.token, 'TeamUp M2M token'),
    requestMode: props.requestMode || 'provider',
    providerId: props.providerId,
  }
}

async function teamUpRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject) {
  const details = auth(authInput)
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, query)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: details.token.startsWith('Token ') ? details.token : `Token ${details.token}`,
    'Content-Type': 'application/json',
    'TeamUp-Request-Mode': details.requestMode || 'provider',
  }
  if (details.providerId) headers['TeamUp-Provider-ID'] = details.providerId
  return requestJson('TeamUp', url.toString(), {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
}

function listAction(path: string, name: string, label: string, description: string) {
  return createAction({
    name,
    displayName: `List ${label}`,
    description,
    requireAuth: true,
    props: {
      search: Property.ShortText({ displayName: 'Search', required: false }),
      ...pageLimitProps,
    },
    async run(context) {
      const props = context.propsValue as { search?: string; page?: number; limit?: number }
      return teamUpRequest(context.auth, path, 'GET', undefined, {
        search: props.search,
        page: props.page ?? 1,
        page_size: props.limit ?? 50,
      })
    },
  })
}

function getAction(path: string, name: string, label: string) {
  return createAction({
    name,
    displayName: `Get ${label}`,
    description: `Fetch one TeamUp ${label.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${label} ID`, required: true }),
    },
    async run(context) {
      return teamUpRequest(context.auth, `${path}/${encodeURIComponent((context.propsValue as { id: string }).id)}`)
    },
  })
}

function createActionFor(path: string, name: string, label: string, description: string) {
  return createAction({
    name,
    displayName: `Create ${label}`,
    description,
    requireAuth: true,
    props: jsonBodyProp,
    async run(context) {
      return teamUpRequest(context.auth, path, 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, `${label} body`))
    },
  })
}

function updateAction(path: string, name: string, label: string) {
  return createAction({
    name,
    displayName: `Update ${label}`,
    description: `Update a TeamUp ${label.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${label} ID`, required: true }),
      ...jsonBodyProp,
    },
    async run(context) {
      const props = context.propsValue as { id: string; body?: unknown }
      return teamUpRequest(context.auth, `${path}/${encodeURIComponent(props.id)}`, 'PATCH', parseJsonObject(props.body, `${label} body`))
    },
  })
}

const bulkCancelEventsAction = createAction({
  name: 'bulk_cancel_events',
  displayName: 'Bulk Cancel Events',
  description: 'Bulk cancel TeamUp events using the documented Events bulk-cancel endpoint. Use exact IDs and approval gates.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return teamUpRequest(context.auth, '/events/bulk_cancel', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Bulk cancel body'))
  },
})

const registerEventAction = createAction({
  name: 'register_customer_for_event',
  displayName: 'Register Customer for Event',
  description: 'Register a customer for a TeamUp event using the documented event register endpoint.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    body: Property.Json({ displayName: 'Registration Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; body?: unknown }
    return teamUpRequest(context.auth, `/events/${encodeURIComponent(props.eventId)}/register`, 'POST', parseJsonObject(props.body, 'Registration body'))
  },
})

const unregisterEventAction = createAction({
  name: 'unregister_customer_from_event',
  displayName: 'Unregister Customer from Event',
  description: 'Unregister a customer from a TeamUp event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    body: Property.Json({ displayName: 'Unregistration Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; body?: unknown }
    return teamUpRequest(context.auth, `/events/${encodeURIComponent(props.eventId)}/unregister`, 'POST', parseJsonObject(props.body, 'Unregistration body'))
  },
})

const createWebhookDestinationAction = createAction({
  name: 'create_webhook_destination',
  displayName: 'Create Webhook Destination',
  description: 'Create a TeamUp webhook destination. Webhook verification is dashboard/provider-managed; this action only registers the documented destination.',
  requireAuth: true,
  props: jsonBodyProp,
  async run(context) {
    return teamUpRequest(context.auth, '/webhook_destinations', 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, 'Webhook destination body'))
  },
})

const eventsPollingTrigger = createTrigger({
  name: 'event_created_or_updated',
  displayName: 'Event Created or Updated',
  description: 'Poll TeamUp events after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  sampleData: { id: 2452452252, name: 'Yoga' },
  async onEnable(context) {
    const result = await teamUpRequest(context.auth, '/events', 'GET', undefined, { page: 1, page_size: 50 })
    await baselineState(context, 'teamup:events', recordsFromResponse(result, ['results']))
  },
  async onDisable(context) {
    await context.store.delete('teamup:events')
  },
  async run(context) {
    const props = context.propsValue as { search?: string }
    const result = await teamUpRequest(context.auth, '/events', 'GET', undefined, { search: props.search, page: 1, page_size: 50 })
    return changedItems(context, 'teamup:events', recordsFromResponse(result, ['results']))
  },
})

export const teamupBusiness = createPiece({
  displayName: 'TeamUp',
  description: 'Fitness studio operations for customers, events, memberships, invoices, registration lifecycle, and webhook destinations.',
  logoUrl: 'https://weavz.io/integrations/teamup-business.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    description: 'Use a TeamUp Business API machine-to-machine token from Settings > Integrations > API Integration.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'M2M Token', required: true }),
      requestMode: Property.StaticDropdown({
        displayName: 'Request Mode',
        required: false,
        defaultValue: 'provider',
        options: { options: [{ label: 'Provider', value: 'provider' }, { label: 'Customer', value: 'customer' }] },
      }),
      providerId: Property.ShortText({ displayName: 'Provider ID', description: 'Optional for franchise or multi-location accounts.', required: false }),
    },
  }),
  actions: [
    listAction('/customers', 'list_customers', 'Customers', 'List TeamUp customers with bounded pagination.'),
    getAction('/customers', 'get_customer', 'Customer'),
    createActionFor('/customers', 'create_customer', 'Customer', 'Create a TeamUp customer. Provider-created customers receive an invitation email.'),
    updateAction('/customers', 'update_customer', 'Customer'),
    listAction('/events', 'list_events', 'Events', 'List TeamUp class/events with bounded pagination.'),
    getAction('/events', 'get_event', 'Event'),
    createActionFor('/events', 'create_event', 'Event', 'Create a TeamUp event/class occurrence.'),
    updateAction('/events', 'update_event', 'Event'),
    registerEventAction,
    unregisterEventAction,
    bulkCancelEventsAction,
    listAction('/memberships', 'list_memberships', 'Memberships', 'List TeamUp memberships with bounded pagination.'),
    listAction('/invoices', 'list_invoices', 'Invoices', 'List TeamUp invoices with bounded pagination.'),
    createWebhookDestinationAction,
  ],
  triggers: [eventsPollingTrigger],
})
