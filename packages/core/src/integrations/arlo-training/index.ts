import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type ArloAuthProps = {
  platform?: string
}

const arloTrainingAuth = PieceAuth.OAuth2({
  description: 'Connect Arlo with an OAuth app approved for your Arlo platform.',
  required: true,
  authUrl: 'https://{platform}.arlo.co/oauth/connect/authorize',
  tokenUrl: 'https://{platform}.arlo.co/oauth/connect/token',
  scope: ['openid', 'profile', 'offline_access', 'read', 'write', 'all_claims'],
  props: {
    platform: Property.ShortText({
      displayName: 'Platform',
      description: 'Arlo platform subdomain, for example demo from https://demo.arlo.co.',
      required: true,
    }),
  },
})
;(arloTrainingAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'

function platformFromAuth(authInput: unknown): string {
  const props = authInput && typeof authInput === 'object' && 'props' in authInput && (authInput as { props?: unknown }).props && typeof (authInput as { props?: unknown }).props === 'object'
    ? (authInput as { props: ArloAuthProps }).props
    : {}
  const platform = props.platform?.trim().toLowerCase()
  if (!platform) throw new Error('Arlo platform name is required.')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(platform)) throw new Error('Arlo platform may contain only lowercase letters, numbers, and hyphens.')
  return platform
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function arloRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: string } = {}) {
  const platform = platformFromAuth(authInput)
  const accessToken = oauthAccessToken(authInput, 'Arlo OAuth access token')
  const url = new URL(path, `https://${platform}.arlo.co`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Accept: 'application/xml',
      Authorization: `Bearer ${accessToken}`,
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/xml' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: options.body } : {}),
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`Arlo API error (${response.status}): ${body || response.statusText}`)
  return { body }
}

const collectionProps = {
  expand: Property.ShortText({ displayName: 'Expand', description: 'Arlo link expansion expression, for example Event or Registration.', required: false }),
  filter: Property.ShortText({ displayName: 'Filter', description: 'Arlo collection filter expression.', required: false }),
  orderby: Property.ShortText({ displayName: 'Order By', description: 'Arlo collection sort expression.', required: false }),
  skip: Property.Number({ displayName: 'Skip', required: false }),
  top: Property.Number({ displayName: 'Top', required: false, defaultValue: 100 }),
}

function listResourceAction(name: string, displayName: string, description: string, resource: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: collectionProps,
    async run(context) {
      const props = context.propsValue as { expand?: string; filter?: string; orderby?: string; skip?: number; top?: number }
      return arloRequest(context.auth, `/api/2012-02-01/auth/resources/${resource}/`, {
        query: { expand: props.expand, filter: props.filter, orderby: props.orderby, skip: props.skip, top: props.top },
      })
    },
  })
}

function getResourceAction(name: string, displayName: string, description: string, resource: string, idLabel: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.Number({ displayName: idLabel, required: true }),
      expand: Property.ShortText({ displayName: 'Expand', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { id: number; expand?: string }
      return arloRequest(context.auth, `/api/2012-02-01/auth/resources/${resource}/${props.id}/`, { query: { expand: props.expand } })
    },
  })
}

function xmlMutationAction(name: string, displayName: string, description: string, resource: string, method: 'POST' | 'PATCH' | 'DELETE') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      pathSuffix: Property.ShortText({ displayName: 'Path Suffix', description: `Path after /${resource}/, for example 123/ or 123/cancelrequests/.`, required: false }),
      xml: Property.LongText({ displayName: 'XML Body', description: 'Arlo XML request body exactly as documented for this resource.', required: method !== 'DELETE' }),
      confirmation: method === 'DELETE'
        ? Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to send the delete request.', required: true })
        : Property.ShortText({ displayName: 'Confirmation', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { pathSuffix?: string; xml?: string; confirmation?: string }
      if (method === 'DELETE' && props.confirmation !== 'DELETE') throw new Error('Type DELETE to send this Arlo delete request.')
      return arloRequest(context.auth, `/api/2012-02-01/auth/resources/${resource}/${props.pathSuffix ?? ''}`, { method, body: props.xml })
    },
  })
}

const createWebhookTrigger = (topic: string, displayName: string) => createTrigger({
  name: topic.replace(/[^a-z0-9]+/g, '_'),
  displayName,
  description: `Receives Arlo ${displayName.toLowerCase()} webhook payloads. Configure the matching webhook in Arlo if API-side subscription is not enabled for the connected account.`,
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { resource: topic, changedAt: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put(`arlo_${topic}_webhook_url`, context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete(`arlo_${topic}_webhook_url`)
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const arloTraining = createPiece({
  displayName: 'Arlo Training',
  description: 'Arlo training and event management operations for events, registrations, contacts, and orders.',
  logoUrl: 'https://weavz.io/integrations/arlo-training.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: arloTrainingAuth,
  actions: [
    listResourceAction('list_events', 'List Events', 'List Arlo event links or expanded event records.', 'events'),
    getResourceAction('get_event', 'Get Event', 'Get one Arlo event by EventID.', 'events', 'Event ID'),
    listResourceAction('list_registrations', 'List Registrations', 'List Arlo registration links or expanded registrations.', 'registrations'),
    getResourceAction('get_registration', 'Get Registration', 'Get one Arlo registration by ID.', 'registrations', 'Registration ID'),
    xmlMutationAction('create_registration', 'Create Registration', 'Create an Arlo registration using documented XML.', 'registrations', 'POST'),
    xmlMutationAction('patch_registration', 'Patch Registration', 'Patch an Arlo registration using documented XML.', 'registrations', 'PATCH'),
    listResourceAction('list_contacts', 'List Contacts', 'List Arlo contacts.', 'contacts'),
    getResourceAction('get_contact', 'Get Contact', 'Get one Arlo contact by ID.', 'contacts', 'Contact ID'),
    xmlMutationAction('create_contact', 'Create Contact', 'Create an Arlo contact using documented XML.', 'contacts', 'POST'),
    xmlMutationAction('patch_contact', 'Patch Contact', 'Patch an Arlo contact using documented XML.', 'contacts', 'PATCH'),
    listResourceAction('list_orders', 'List Orders', 'List Arlo orders.', 'orders'),
    getResourceAction('get_order', 'Get Order', 'Get one Arlo order by ID.', 'orders', 'Order ID'),
    xmlMutationAction('create_order', 'Create Order', 'Create an Arlo order using documented XML.', 'orders', 'POST'),
    xmlMutationAction('patch_order', 'Patch Order', 'Patch an Arlo order using documented XML.', 'orders', 'PATCH'),
    xmlMutationAction('cancel_order', 'Cancel Order', 'Create an Arlo order cancellation request.', 'orders', 'POST'),
  ],
  triggers: [
    createWebhookTrigger('event', 'Event Webhook'),
    createWebhookTrigger('registration', 'Registration Webhook'),
    createWebhookTrigger('order', 'Order Webhook'),
  ],
})
