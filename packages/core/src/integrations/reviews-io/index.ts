import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.reviews.io'

type ReviewsIoAuth = { store: string; apiKey: string }

async function reviewsIoRequest(auth: ReviewsIoAuth, path: string, options: {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: Record<string, unknown>
} = {}) {
  const params = new URLSearchParams()
  params.set('store', auth.store)
  params.set('apikey', auth.apiKey)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const response = await fetch(`${BASE_URL}${path}?${params}`, {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json' },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`REVIEWS.io API error (${response.status}): ${await response.text()}`)
  }
  return response.json()
}

const listCompanyReviews = createAction({
  name: 'list_company_reviews',
  displayName: 'List Company Reviews',
  description: 'Retrieve company reviews from REVIEWS.io with rating, date, order, branch, and pagination filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    minRating: Property.Number({ displayName: 'Minimum Rating', required: false }),
    maxRating: Property.Number({ displayName: 'Maximum Rating', required: false }),
    minDate: Property.ShortText({ displayName: 'Minimum Date', description: 'YYYY-MM-DD or provider-supported date string.', required: false }),
    maxDate: Property.ShortText({ displayName: 'Maximum Date', required: false }),
    orderNumber: Property.ShortText({ displayName: 'Order Number', required: false }),
    includeReplies: Property.Checkbox({ displayName: 'Include Replies', required: false, defaultValue: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { page?: number; perPage?: number; minRating?: number; maxRating?: number; minDate?: string; maxDate?: string; orderNumber?: string; includeReplies?: boolean }
    return reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, '/merchant/reviews', {
      query: { page: p.page ?? 1, per_page: p.perPage ?? 50, min_rating: p.minRating, max_rating: p.maxRating, min_date: p.minDate, max_date: p.maxDate, order_number: p.orderNumber, include_replies: p.includeReplies ? 1 : undefined },
    })
  },
})

const listProductReviews = createAction({
  name: 'list_product_reviews',
  displayName: 'List Product Reviews',
  description: 'Retrieve product reviews from REVIEWS.io by SKU, rating, date, and pagination filters.',
  requireAuth: true,
  props: {
    sku: Property.ShortText({ displayName: 'SKU', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    minRating: Property.Number({ displayName: 'Minimum Rating', required: false }),
    maxRating: Property.Number({ displayName: 'Maximum Rating', required: false }),
    minDate: Property.ShortText({ displayName: 'Minimum Date', required: false }),
    maxDate: Property.ShortText({ displayName: 'Maximum Date', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { sku?: string; page?: number; perPage?: number; minRating?: number; maxRating?: number; minDate?: string; maxDate?: string }
    return reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, '/product/review', {
      query: { sku: p.sku, page: p.page ?? 1, per_page: p.perPage ?? 50, min_rating: p.minRating, max_rating: p.maxRating, min_date: p.minDate, max_date: p.maxDate },
    })
  },
})

const queueCompanyInvitation = createAction({
  name: 'queue_company_invitation',
  displayName: 'Queue Company Review Invitation',
  description: 'Queue a REVIEWS.io company review invitation email.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Customer Name', required: true }),
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    templateId: Property.ShortText({ displayName: 'Template ID', required: false }),
    dateSend: Property.ShortText({ displayName: 'Send Date', description: 'Provider-supported send time.', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { name: string; email: string; orderId?: string; templateId?: string; dateSend?: string }
    return reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, '/merchant/invitation', {
      method: 'POST',
      body: { name: p.name, email: p.email, order_id: p.orderId, template_id: p.templateId, date_send: p.dateSend },
    })
  },
})

const queueProductInvitation = createAction({
  name: 'queue_product_invitation',
  displayName: 'Queue Product Review Invitation',
  description: 'Queue a REVIEWS.io product review invitation email with product SKUs.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Customer Name', required: true }),
    email: Property.ShortText({ displayName: 'Customer Email', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    products: Property.Json({ displayName: 'Products', description: 'Array of product objects; each should include sku and may include name, page_url, image_url, and description.', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    countryCode: Property.ShortText({ displayName: 'Country Code', required: false }),
    branch: Property.ShortText({ displayName: 'Branch', required: false }),
    templateId: Property.ShortText({ displayName: 'Template ID', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { name: string; email: string; orderId: string; products: unknown; phone?: string; countryCode?: string; branch?: string; templateId?: string }
    return reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, '/product/invitation', {
      method: 'POST',
      body: { name: p.name, email: p.email, order_id: p.orderId, products: p.products, phone: p.phone, country_code: p.countryCode, branch: p.branch, template_id: p.templateId },
    })
  },
})

const createProductReview = createAction({
  name: 'create_product_review',
  displayName: 'Create Product Review',
  description: 'Create a REVIEWS.io product review. Provider defaults may leave the review inactive until moderation.',
  requireAuth: true,
  props: {
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
    name: Property.ShortText({ displayName: 'Reviewer Name', required: true }),
    email: Property.ShortText({ displayName: 'Reviewer Email', required: true }),
    rating: Property.Number({ displayName: 'Rating', required: true }),
    review: Property.LongText({ displayName: 'Review Text', required: true }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: false }),
    attributes: Property.Json({ displayName: 'Reviewer Attributes', required: false }),
    ratings: Property.Json({ displayName: 'Sub-Ratings', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { sku: string; name: string; email: string; rating: number; review: string; orderId?: string; attributes?: Record<string, unknown>; ratings?: Record<string, unknown> }
    return reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, '/product/review/new', {
      method: 'POST',
      body: { sku: p.sku, name: p.name, email: p.email, rating: p.rating, review: p.review, order_id: p.orderId, attribute: p.attributes, ratings: p.ratings },
    })
  },
})

const tagReview = createAction({
  name: 'tag_review',
  displayName: 'Tag Review',
  description: 'Add a tag to a REVIEWS.io company or product review.',
  requireAuth: true,
  props: {
    reviewType: Property.StaticDropdown({ displayName: 'Review Type', required: true, options: { options: [{ label: 'Company', value: 'company' }, { label: 'Product', value: 'product' }] } }),
    reviewId: Property.ShortText({ displayName: 'Review ID', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { reviewType: 'company' | 'product'; reviewId: string; tag: string }
    const prefix = p.reviewType === 'company' ? '/review' : '/product-review'
    return reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, `${prefix}/tag/${encodeURIComponent(p.reviewId)}`, { method: 'POST', body: { tag: p.tag } })
  },
})

const newReview = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Creates a REVIEWS.io webhook for submitted company or product reviews.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    webhookType: Property.StaticDropdown({
      displayName: 'Webhook Type',
      required: true,
      defaultValue: 'company_review',
      options: { options: ['company_review', 'positive_company_review', 'negative_company_review', 'product_review', 'positive_product_review', 'negative_product_review'].map(value => ({ label: value, value })) },
    }),
    includes: Property.ShortText({ displayName: 'Includes', description: 'Comma-separated includes such as tags,product,user,photo,video.', required: false }),
  },
  sampleData: { id: '12345', review_type: 'company', order_id: '#123', rating: 5, comments: 'Excellent', user: { name: 'Customer', email_address: 'customer@example.com' } },
  async onEnable(context) {
    const p = context.propsValue as unknown as { webhookType: string; includes?: string }
    const response = await reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, '/webhook/add', { method: 'POST', body: { type: p.webhookType, url: context.webhookUrl, includes: p.includes } }) as { webhook?: string | number }
    await context.store.put('webhookId', response.webhook)
  },
  async onDisable(context) {
    const webhookId = await context.store.get<string | number>('webhookId')
    if (webhookId) await reviewsIoRequest(context.auth as unknown as ReviewsIoAuth, `/webhook/remove/${encodeURIComponent(String(webhookId))}`, { method: 'POST' })
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const reviewsIo = createPiece({
  displayName: 'REVIEWS.io',
  description: 'Collect, retrieve, tag, and react to company and product reviews in REVIEWS.io.',
  logoUrl: 'https://weavz.io/integrations/reviews-io.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Store API Credentials',
    description: 'REVIEWS.io public store key and private API key.',
    required: true,
    props: {
      store: Property.ShortText({ displayName: 'Store Key', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'Private API Key', required: true }),
    },
  }),
  actions: [listCompanyReviews, listProductReviews, queueCompanyInvitation, queueProductInvitation, createProductReview, tagReview],
  triggers: [newReview],
})
