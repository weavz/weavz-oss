import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.aftership.com/v4'

async function aftershipRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'as-api-key': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`AfterShip API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createTrackingAction = createAction({
  name: 'create_tracking',
  displayName: 'Create Tracking',
  description: 'Create a new tracking in AfterShip',
  requireAuth: true,
  props: {
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: true }),
    slug: Property.ShortText({ displayName: 'Carrier Slug', description: 'Carrier slug (e.g., usps, ups, fedex, dhl). Leave empty for auto-detection.', required: false }),
    title: Property.ShortText({ displayName: 'Title', description: 'Shipment title or order ID', required: false }),
    customerName: Property.ShortText({ displayName: 'Customer Name', required: false }),
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: false }),
    emails: Property.ShortText({ displayName: 'Notification Emails', description: 'Comma-separated emails for notifications', required: false }),
  },
  async run(context) {
    const { trackingNumber, slug, title, customerName, orderNumber, emails } = context.propsValue as unknown as {
      trackingNumber: string; slug?: string; title?: string; customerName?: string; orderNumber?: string; emails?: string
    }
    const tracking: Record<string, unknown> = { tracking_number: trackingNumber }
    if (slug) tracking.slug = slug
    if (title) tracking.title = title
    if (customerName) tracking.customer_name = customerName
    if (orderNumber) tracking.order_number = orderNumber
    if (emails) tracking.emails = emails.split(',').map(e => e.trim())
    return aftershipRequest(context.auth as unknown as string, '/trackings', 'POST', { tracking })
  },
})

const getTrackingAction = createAction({
  name: 'get_tracking',
  displayName: 'Get Tracking',
  description: 'Get tracking details by slug and tracking number',
  requireAuth: true,
  props: {
    slug: Property.ShortText({ displayName: 'Carrier Slug', description: 'Carrier slug (e.g., usps, ups, fedex)', required: true }),
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: true }),
  },
  async run(context) {
    const { slug, trackingNumber } = context.propsValue as unknown as { slug: string; trackingNumber: string }
    return aftershipRequest(context.auth as unknown as string, `/trackings/${slug}/${trackingNumber}`)
  },
})

const listTrackingsAction = createAction({
  name: 'list_trackings',
  displayName: 'List Trackings',
  description: 'List all trackings with optional filtering',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    tag: Property.StaticDropdown({
      displayName: 'Status Tag', required: false,
      options: {
        options: [
          { label: 'Pending', value: 'Pending' },
          { label: 'Info Received', value: 'InfoReceived' },
          { label: 'In Transit', value: 'InTransit' },
          { label: 'Out for Delivery', value: 'OutForDelivery' },
          { label: 'Attempt Fail', value: 'AttemptFail' },
          { label: 'Delivered', value: 'Delivered' },
          { label: 'Available for Pickup', value: 'AvailableForPickup' },
          { label: 'Exception', value: 'Exception' },
          { label: 'Expired', value: 'Expired' },
        ],
      },
    }),
    slug: Property.ShortText({ displayName: 'Carrier Slug', description: 'Filter by carrier slug', required: false }),
    createdAtMin: Property.ShortText({ displayName: 'Created After', description: 'ISO 8601 date (e.g., 2025-01-01T00:00:00+00:00)', required: false }),
  },
  async run(context) {
    const { page, limit, tag, slug, createdAtMin } = context.propsValue as unknown as {
      page?: number; limit?: number; tag?: string; slug?: string; createdAtMin?: string
    }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 100))
    if (tag) params.set('tag', tag)
    if (slug) params.set('slug', slug)
    if (createdAtMin) params.set('created_at_min', createdAtMin)
    return aftershipRequest(context.auth as unknown as string, `/trackings?${params}`)
  },
})

const deleteTrackingAction = createAction({
  name: 'delete_tracking',
  displayName: 'Delete Tracking',
  description: 'Delete a tracking by slug and tracking number',
  requireAuth: true,
  props: {
    slug: Property.ShortText({ displayName: 'Carrier Slug', required: true }),
    trackingNumber: Property.ShortText({ displayName: 'Tracking Number', required: true }),
  },
  async run(context) {
    const { slug, trackingNumber } = context.propsValue as unknown as { slug: string; trackingNumber: string }
    return aftershipRequest(context.auth as unknown as string, `/trackings/${slug}/${trackingNumber}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the AfterShip API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return aftershipRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const trackingUpdatedTrigger = createTrigger({
  name: 'tracking_updated',
  displayName: 'Tracking Updated',
  description: 'Triggers when a tracking status is updated in AfterShip',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'tracking_update',
    msg: {
      id: 'abc123',
      tracking_number: '1Z999AA10123456784',
      slug: 'ups',
      tag: 'InTransit',
      title: 'Order #1001',
      checkpoints: [{
        tag: 'InTransit',
        message: 'In transit',
        checkpoint_time: '2025-01-15T10:00:00',
        location: 'New York, NY',
      }],
    },
  },
  async onEnable(context) {
    // AfterShip webhooks are configured via the dashboard or API settings.
    // Store the webhook URL for reference.
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const aftership = createPiece({
  displayName: 'AfterShip',
  description: 'Shipment tracking platform for e-commerce with multi-carrier support',
  logoUrl: 'https://weavz.io/integrations/aftership.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your AfterShip API key (Settings > API Keys)',
    required: true,
  }),
  actions: [createTrackingAction, getTrackingAction, listTrackingsAction, deleteTrackingAction, customApiCallAction],
  triggers: [trackingUpdatedTrigger],
})
