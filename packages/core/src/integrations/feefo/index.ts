import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.feefo.com/api'

async function feefoRequest(token: string, path: string, options: {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: Record<string, unknown>
} = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const url = `${BASE_URL}${path}${params.size ? `?${params}` : ''}`
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`Feefo API error (${response.status}): ${await response.text()}`)
  }
  const text = await response.text()
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return { message: text }
  }
}

const merchantProp = Property.ShortText({ displayName: 'Merchant Identifier', required: true })

const listReviews = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'Retrieve Feefo service, product, NPS, or combined reviews with official Reviews API filters.',
  requireAuth: true,
  props: {
    merchantIdentifier: merchantProp,
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: true,
      defaultValue: 'all',
      options: { options: ['all', 'service', 'product', 'nps'].map(value => ({ label: value, value })) },
    }),
    productSku: Property.ShortText({ displayName: 'Product SKU', required: false }),
    orderReference: Property.ShortText({ displayName: 'Order Reference', required: false }),
    customerEmail: Property.ShortText({ displayName: 'Customer Email', required: false }),
    rating: Property.ShortText({ displayName: 'Rating', required: false }),
    moderationStatus: Property.StaticDropdown({
      displayName: 'Moderation Status',
      required: false,
      options: { options: ['published', 'pending', 'rejected', 'all'].map(value => ({ label: value, value })) },
    }),
    dateTime: Property.ShortText({ displayName: 'Date Time', description: 'Filter reviews created on a UTC date/time.', required: false }),
    updatedDateTime: Property.ShortText({ displayName: 'Updated Date Time', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    fullThread: Property.Checkbox({ displayName: 'Include Full Thread', required: false, defaultValue: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { merchantIdentifier: string; mode: string; productSku?: string; orderReference?: string; customerEmail?: string; rating?: string; moderationStatus?: string; dateTime?: string; updatedDateTime?: string; page?: number; pageSize?: number; fullThread?: boolean }
    return feefoRequest(context.auth as unknown as string, `/20/reviews/${p.mode}`, {
      query: {
        merchant_identifier: p.merchantIdentifier,
        product_sku: p.productSku,
        order_reference: p.orderReference,
        customer_email: p.customerEmail,
        rating: p.rating,
        moderation_status: p.moderationStatus,
        date_time: p.dateTime,
        updated_date_time: p.updatedDateTime,
        page: p.page ?? 1,
        page_size: p.pageSize ?? 50,
        full_thread: p.fullThread ? 'include' : undefined,
      },
    })
  },
})

const enterSale = createAction({
  name: 'enter_sale',
  displayName: 'Enter Sale',
  description: 'Upload a Feefo sale line to trigger feedback collection according to merchant settings.',
  requireAuth: true,
  props: {
    merchantIdentifier: merchantProp,
    name: Property.ShortText({ displayName: 'Customer Name', required: true }),
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    orderRef: Property.ShortText({ displayName: 'Order Reference', required: true }),
    description: Property.ShortText({ displayName: 'Product or Service Description', required: true }),
    customerRef: Property.ShortText({ displayName: 'Customer Reference', required: false }),
    saleDate: Property.ShortText({ displayName: 'Sale Date', description: 'Date the transaction took place.', required: false }),
    feedbackDate: Property.ShortText({ displayName: 'Feedback Date', description: 'Date when the feedback request email should be sent.', required: false }),
    productSearchCode: Property.ShortText({ displayName: 'Product Search Code / SKU', required: false }),
    productLink: Property.ShortText({ displayName: 'Product Link', required: false }),
    amount: Property.Number({ displayName: 'Amount', required: false }),
    currency: Property.ShortText({ displayName: 'Currency', description: 'Three-letter ISO currency code.', required: false }),
    tag: Property.ShortText({ displayName: 'Tags', description: 'Feefo tag string, for example [saleschannel=web,productline=Shoes].', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { merchantIdentifier: string; name: string; email: string; orderRef: string; description: string; customerRef?: string; saleDate?: string; feedbackDate?: string; productSearchCode?: string; productLink?: string; amount?: number; currency?: string; tag?: string }
    return feefoRequest(context.auth as unknown as string, '/20/entersaleremotely', {
      method: 'POST',
      body: {
        merchantidentifier: p.merchantIdentifier,
        name: p.name,
        email: p.email,
        customerref: p.customerRef,
        date: p.saleDate,
        feedbackdate: p.feedbackDate,
        orderref: p.orderRef,
        description: p.description,
        productsearchcode: p.productSearchCode,
        productlink: p.productLink,
        amount: p.amount,
        currency: p.currency,
        tag: p.tag,
      },
    })
  },
})

const getProductRatings = createAction({
  name: 'get_product_ratings',
  displayName: 'Get Product Ratings',
  description: 'Retrieve Feefo product ratings for a merchant and optional SKU filter.',
  requireAuth: true,
  props: {
    merchantIdentifier: merchantProp,
    productSku: Property.ShortText({ displayName: 'Product SKU', required: false }),
    sincePeriod: Property.StaticDropdown({ displayName: 'Since Period', required: false, defaultValue: 'year', options: { options: ['month', 'year', 'all'].map(value => ({ label: value, value })) } }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { merchantIdentifier: string; productSku?: string; sincePeriod?: string }
    return feefoRequest(context.auth as unknown as string, '/20/products/ratings', {
      query: { merchant_identifier: p.merchantIdentifier, product_sku: p.productSku, since_period: p.sincePeriod ?? 'year' },
    })
  },
})

const newReview = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Polls Feefo reviews and emits reviews created or updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    merchantIdentifier: merchantProp,
    mode: Property.StaticDropdown({ displayName: 'Mode', required: true, defaultValue: 'all', options: { options: ['all', 'service', 'product', 'nps'].map(value => ({ label: value, value })) } }),
  },
  sampleData: { id: 'feedback-1', rating: 5, review: 'Helpful team', updated_date: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const p = context.propsValue as unknown as { merchantIdentifier: string; mode: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await feefoRequest(context.auth as unknown as string, `/20/reviews/${p.mode}`, {
      query: { merchant_identifier: p.merchantIdentifier, updated_date_time: lastPoll, page_size: 100 },
    }) as { reviews?: unknown[]; feedback?: unknown[] }
    await context.store.put('lastPoll', now)
    return result.reviews ?? result.feedback ?? []
  },
})

const feefoOAuth = PieceAuth.OAuth2({
  displayName: 'Feefo OAuth2',
  description: 'Use a Feefo App Key through OAuth2 client credentials.',
  required: true,
  props: {},
  authUrl: 'https://api.feefo.com/api/oauth/v2/token',
  tokenUrl: 'https://api.feefo.com/api/oauth/v2/token',
  scope: [],
} as any)
;(feefoOAuth as unknown as { grantType: string }).grantType = 'client_credentials'

export const feefo = createPiece({
  displayName: 'Feefo',
  description: 'Retrieve Feefo reviews and ratings and upload sales to request customer feedback.',
  logoUrl: 'https://weavz.io/integrations/feefo.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: feefoOAuth,
  actions: [listReviews, enterSale, getProductRatings],
  triggers: [newReview],
})
