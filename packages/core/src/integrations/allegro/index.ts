import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const API_BASE_URL = 'https://api.allegro.pl'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addQuery(path: string, values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function allegroRequest(auth: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Allegro OAuth access token')}`,
      Accept: 'application/vnd.allegro.public.v1+json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/vnd.allegro.public.v1+json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Allegro API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listSaleOffersAction = createAction({
  name: 'list_sale_offers',
  displayName: 'List Sale Offers',
  description: 'List Allegro sale offers for the connected seller with publication and paging filters.',
  requireAuth: true,
  props: {
    publicationStatus: Property.ShortText({ displayName: 'Publication Status', description: 'Optional status such as ACTIVE, INACTIVE, ENDED, or ACTIVATING.', required: false }),
    phrase: Property.ShortText({ displayName: 'Search Phrase', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return allegroRequest(context.auth, addQuery('/sale/offers', {
      'publication.status': props.publicationStatus,
      phrase: props.phrase,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const getSaleOfferAction = createAction({
  name: 'get_sale_offer',
  displayName: 'Get Sale Offer',
  description: 'Get an Allegro sale offer by offer ID.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
  },
  async run(context) {
    const { offerId } = context.propsValue as { offerId: string }
    return allegroRequest(context.auth, `/sale/offers/${encodeURIComponent(offerId)}`)
  },
})

const createProductOfferAction = createAction({
  name: 'create_product_offer',
  displayName: 'Create Product Offer',
  description: 'Create an Allegro product offer with the documented product-offer payload.',
  requireAuth: true,
  props: {
    offer: Property.Json({ displayName: 'Product Offer Payload', required: true }),
  },
  async run(context) {
    const { offer } = context.propsValue as { offer: JsonObject }
    return allegroRequest(context.auth, '/sale/product-offers', 'POST', offer)
  },
})

const updateProductOfferAction = createAction({
  name: 'update_product_offer',
  displayName: 'Update Product Offer',
  description: 'Update an Allegro product offer by offer ID with the documented product-offer payload.',
  requireAuth: true,
  props: {
    offerId: Property.ShortText({ displayName: 'Offer ID', required: true }),
    offer: Property.Json({ displayName: 'Product Offer Payload', required: true }),
  },
  async run(context) {
    const { offerId, offer } = context.propsValue as { offerId: string; offer: JsonObject }
    return allegroRequest(context.auth, `/sale/product-offers/${encodeURIComponent(offerId)}`, 'PUT', offer)
  },
})

const changeOfferPublicationAction = createAction({
  name: 'change_offer_publication',
  displayName: 'Change Offer Publication',
  description: 'Create an Allegro offer publication command to activate, end, or otherwise change offer publication.',
  requireAuth: true,
  props: {
    commandId: Property.ShortText({ displayName: 'Command ID', description: 'Client-generated UUID for idempotent command tracking.', required: true }),
    payload: Property.Json({ displayName: 'Publication Command Payload', description: 'Official offer-publication-commands payload.', required: true }),
  },
  async run(context) {
    const { commandId, payload } = context.propsValue as { commandId: string; payload: JsonObject }
    return allegroRequest(context.auth, `/sale/offer-publication-commands/${encodeURIComponent(commandId)}`, 'PUT', payload)
  },
})

const listCheckoutFormsAction = createAction({
  name: 'list_checkout_forms',
  displayName: 'List Checkout Forms',
  description: 'List Allegro order checkout forms with date, status, and paging filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    lineItemsBoughtAtGte: Property.ShortText({ displayName: 'Bought At From', description: 'ISO 8601 datetime for lineItems.boughtAt.gte.', required: false }),
    lineItemsBoughtAtLte: Property.ShortText({ displayName: 'Bought At To', description: 'ISO 8601 datetime for lineItems.boughtAt.lte.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return allegroRequest(context.auth, addQuery('/order/checkout-forms', {
      status: props.status,
      'lineItems.boughtAt.gte': props.lineItemsBoughtAtGte,
      'lineItems.boughtAt.lte': props.lineItemsBoughtAtLte,
      limit: props.limit ?? 50,
      offset: props.offset,
    }))
  },
})

const getCheckoutFormAction = createAction({
  name: 'get_checkout_form',
  displayName: 'Get Checkout Form',
  description: 'Get an Allegro order checkout form by ID.',
  requireAuth: true,
  props: {
    checkoutFormId: Property.ShortText({ displayName: 'Checkout Form ID', required: true }),
  },
  async run(context) {
    const { checkoutFormId } = context.propsValue as { checkoutFormId: string }
    return allegroRequest(context.auth, `/order/checkout-forms/${encodeURIComponent(checkoutFormId)}`)
  },
})

const listOrderEventsAction = createAction({
  name: 'list_order_events',
  displayName: 'List Order Events',
  description: 'List Allegro order events for incremental order synchronization.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From Event ID', required: false }),
    type: Property.ShortText({ displayName: 'Event Type', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return allegroRequest(context.auth, addQuery('/order/events', {
      from: props.from,
      type: props.type,
      limit: props.limit ?? 100,
    }))
  },
})

const newOrderEventTrigger = createTrigger({
  name: 'new_order_event',
  displayName: 'New Order Event',
  description: 'Poll Allegro order events and emit events not seen on the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Event Type', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { id: 'event-id', type: 'READY_FOR_PROCESSING', order: { checkoutForm: { id: 'checkout-form-id' } } },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const result = await allegroRequest(context.auth, addQuery('/order/events', { type: props.type, limit: props.limit ?? 100 })) as JsonObject
    const events = Array.isArray(result.events) ? result.events as JsonObject[] : []
    await context.store.put('lastEventId', typeof events[0]?.id === 'string' ? events[0].id : null)
  },
  async onDisable(context) {
    await context.store.delete('lastEventId')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const from = await context.store.get('lastEventId') as string | null
    const result = await allegroRequest(context.auth, addQuery('/order/events', { from, type: props.type, limit: props.limit ?? 100 })) as JsonObject
    const events = Array.isArray(result.events) ? result.events as JsonObject[] : []
    if (events[0]?.id) await context.store.put('lastEventId', events[0].id)
    return from ? events.filter(event => event.id !== from) : []
  },
})

const allegroAuth = PieceAuth.OAuth2({
  displayName: 'Allegro OAuth2',
  description: 'Connect Allegro with OAuth2 authorization code. OAuth app credentials are configured in Weavz, not in action props.',
  required: true,
  props: {
    marketplace: Property.StaticDropdown({
      displayName: 'Marketplace',
      required: false,
      defaultValue: 'https://allegro.pl',
      options: { options: [
        { label: 'Poland', value: 'https://allegro.pl' },
        { label: 'Czechia', value: 'https://allegro.cz' },
        { label: 'Slovakia', value: 'https://allegro.sk' },
        { label: 'Hungary', value: 'https://allegro.hu' },
      ] },
    }),
  },
  authUrl: '{marketplace}/auth/oauth/authorize',
  tokenUrl: 'https://allegro.pl/auth/oauth/token',
  scope: ['allegro_api'],
} as any)
;(allegroAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'HEADER'

export const allegro = createPiece({
  displayName: 'Allegro',
  description: 'Manage Allegro marketplace offers, product offers, order checkout forms, and incremental order events.',
  logoUrl: 'https://weavz.io/integrations/allegro.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: allegroAuth,
  actions: [
    listSaleOffersAction,
    getSaleOfferAction,
    createProductOfferAction,
    updateProductOfferAction,
    changeOfferPublicationAction,
    listCheckoutFormsAction,
    getCheckoutFormAction,
    listOrderEventsAction,
  ],
  triggers: [newOrderEventTrigger],
})
