import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.yextapis.com/v2'
const DEFAULT_VERSION = '20260622'

type YextAuth = { apiKey: string }

async function yextRequest(auth: YextAuth, accountId: string, path: string, options: {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: Record<string, unknown>
} = {}) {
  const params = new URLSearchParams()
  params.set('v', String(options.query?.v ?? DEFAULT_VERSION))
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && key !== 'v') params.set(key, String(value))
  }
  const response = await fetch(`${BASE_URL}/accounts/${encodeURIComponent(accountId)}${path}?${params}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`Yext API error (${response.status}): ${await response.text()}`)
  }
  return response.status === 204 ? {} : response.json()
}

const accountIdProp = Property.ShortText({ displayName: 'Account ID', description: 'Yext account ID. Use me for the authenticated account.', required: true, defaultValue: 'me' })
const reviewIdProp = Property.ShortText({ displayName: 'Review ID', required: true })

const listReviews = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'List Yext reviews with optional entity, status, rating, and date filters.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    entityId: Property.ShortText({ displayName: 'Entity ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: ['LIVE', 'QUARANTINED', 'REMOVED'].map(value => ({ label: value, value })) },
    }),
    minRating: Property.Number({ displayName: 'Minimum Rating', required: false }),
    maxRating: Property.Number({ displayName: 'Maximum Rating', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { accountId: string; entityId?: string; status?: string; minRating?: number; maxRating?: number; limit?: number; offset?: number }
    return yextRequest(context.auth as unknown as YextAuth, p.accountId, '/reviews', {
      query: { entityId: p.entityId, status: p.status, minRating: p.minRating, maxRating: p.maxRating, limit: p.limit ?? 50, offset: p.offset ?? 0 },
    })
  },
})

const getReview = createAction({
  name: 'get_review',
  displayName: 'Get Review',
  description: 'Retrieve one Yext review by ID.',
  requireAuth: true,
  props: { accountId: accountIdProp, reviewId: reviewIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { accountId: string; reviewId: string }
    return yextRequest(context.auth as unknown as YextAuth, p.accountId, `/reviews/${encodeURIComponent(p.reviewId)}`)
  },
})

const createReview = createAction({
  name: 'create_review',
  displayName: 'Create Review',
  description: 'Create a first-party or external first-party review in Yext.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    entityId: Property.ShortText({ displayName: 'Entity ID', required: true }),
    authorName: Property.ShortText({ displayName: 'Author Name', required: true }),
    rating: Property.Number({ displayName: 'Rating', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    authorEmail: Property.ShortText({ displayName: 'Author Email', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, defaultValue: 'LIVE', options: { options: ['LIVE', 'QUARANTINED'].map(value => ({ label: value, value })) } }),
    date: Property.ShortText({ displayName: 'Review Date', description: 'ISO-8601 date/time or YYYY-MM-DD.', required: false }),
    publisherId: Property.ShortText({ displayName: 'Publisher ID', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const { accountId, ...body } = context.propsValue as unknown as Record<string, unknown> & { accountId: string }
    return yextRequest(context.auth as unknown as YextAuth, accountId, '/reviews', { method: 'POST', body })
  },
})

const updateReview = createAction({
  name: 'update_review',
  displayName: 'Update Review',
  description: 'Update Yext review fields such as rating, content, author, or status.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    reviewId: reviewIdProp,
    rating: Property.Number({ displayName: 'Rating', required: false }),
    content: Property.LongText({ displayName: 'Content', required: false }),
    authorName: Property.ShortText({ displayName: 'Author Name', required: false }),
    authorEmail: Property.ShortText({ displayName: 'Author Email', required: false }),
    status: Property.StaticDropdown({ displayName: 'Status', required: false, options: { options: ['LIVE', 'QUARANTINED', 'REMOVED'].map(value => ({ label: value, value })) } }),
  },
  async run(context) {
    const { accountId, reviewId, ...body } = context.propsValue as unknown as Record<string, unknown> & { accountId: string; reviewId: string }
    return yextRequest(context.auth as unknown as YextAuth, accountId, `/reviews/${encodeURIComponent(reviewId)}`, { method: 'PUT', body })
  },
})

const createReviewComment = createAction({
  name: 'create_review_comment',
  displayName: 'Create Review Comment',
  description: 'Reply to a review by creating a public or private Yext review comment.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    reviewId: reviewIdProp,
    content: Property.LongText({ displayName: 'Comment', required: true }),
    visibility: Property.StaticDropdown({ displayName: 'Visibility', required: false, defaultValue: 'PUBLIC', options: { options: ['PUBLIC', 'PRIVATE'].map(value => ({ label: value, value })) } }),
    suppressReviewerContact: Property.Checkbox({ displayName: 'Suppress Reviewer Contact', required: false, defaultValue: false }),
  },
  async run(context) {
    const { accountId, reviewId, ...body } = context.propsValue as unknown as Record<string, unknown> & { accountId: string; reviewId: string }
    return yextRequest(context.auth as unknown as YextAuth, accountId, `/reviews/${encodeURIComponent(reviewId)}/comments`, { method: 'POST', body })
  },
})

const updateReviewComment = createAction({
  name: 'update_review_comment',
  displayName: 'Update Review Comment',
  description: 'Update a Yext review comment.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    reviewId: reviewIdProp,
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    content: Property.LongText({ displayName: 'Comment', required: false }),
    visibility: Property.StaticDropdown({ displayName: 'Visibility', required: false, options: { options: ['PUBLIC', 'PRIVATE'].map(value => ({ label: value, value })) } }),
  },
  async run(context) {
    const { accountId, reviewId, commentId, ...body } = context.propsValue as unknown as Record<string, unknown> & { accountId: string; reviewId: string; commentId: string }
    return yextRequest(context.auth as unknown as YextAuth, accountId, `/reviews/${encodeURIComponent(reviewId)}/comments/${encodeURIComponent(commentId)}`, { method: 'PUT', body })
  },
})

const deleteReviewComment = createAction({
  name: 'delete_review_comment',
  displayName: 'Delete Review Comment',
  description: 'Delete a comment from a Yext review.',
  requireAuth: true,
  props: { accountId: accountIdProp, reviewId: reviewIdProp, commentId: Property.ShortText({ displayName: 'Comment ID', required: true }) },
  async run(context) {
    const p = context.propsValue as unknown as { accountId: string; reviewId: string; commentId: string }
    return yextRequest(context.auth as unknown as YextAuth, p.accountId, `/reviews/${encodeURIComponent(p.reviewId)}/comments/${encodeURIComponent(p.commentId)}`, { method: 'DELETE' })
  },
})

const syncListing = createAction({
  name: 'force_sync_listing',
  displayName: 'Force Sync Listing',
  description: 'Force Yext Listings to sync selected locations and publishers.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    locationIds: Property.ShortText({ displayName: 'Location IDs', description: 'Comma-separated Yext location IDs. Leave blank to use all subscribed locations.', required: false }),
    publisherIds: Property.ShortText({ displayName: 'Publisher IDs', description: 'Comma-separated publisher IDs. Leave blank to use all subscribed publishers.', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { accountId: string; locationIds?: string; publisherIds?: string }
    return yextRequest(context.auth as unknown as YextAuth, p.accountId, '/listings/listings/forcesync', {
      method: 'PUT',
      query: { locationIds: p.locationIds, publisherIds: p.publisherIds },
    })
  },
})

const updateEntity = createAction({
  name: 'update_entity',
  displayName: 'Update Entity',
  description: 'Patch Yext entity fields used for local listings, such as name, address, phone, hours, and URLs.',
  requireAuth: true,
  props: {
    accountId: accountIdProp,
    entityId: Property.ShortText({ displayName: 'Entity ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Yext entity fields to update.', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { accountId: string; entityId: string; fields: Record<string, unknown> }
    return yextRequest(context.auth as unknown as YextAuth, p.accountId, `/entities/${encodeURIComponent(p.entityId)}`, { method: 'PUT', body: p.fields })
  },
})

const newReview = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Triggers when Yext returns a review created after the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { accountId: accountIdProp, entityId: Property.ShortText({ displayName: 'Entity ID', required: false }) },
  sampleData: { id: 123, entityId: 'location-1', rating: 5, content: 'Great service', date: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const p = context.propsValue as unknown as { accountId: string; entityId?: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await yextRequest(context.auth as unknown as YextAuth, p.accountId, '/reviews', { query: { entityId: p.entityId, limit: 100 } }) as { response?: { reviews?: Array<Record<string, unknown>> } }
    await context.store.put('lastPoll', now)
    return (result.response?.reviews ?? []).filter(review => String(review.date ?? review.createdDate ?? '') > lastPoll)
  },
})

export const yext = createPiece({
  displayName: 'Yext',
  description: 'Local listings, entity data, reviews, and review responses for Yext accounts.',
  logoUrl: 'https://weavz.io/integrations/yext.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'API Key',
    description: 'Yext Management API key with Reviews, Listings, or Entities permissions.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listReviews, getReview, createReview, updateReview, createReviewComment, updateReviewComment, deleteReviewComment, updateEntity, syncListing],
  triggers: [newReview],
})
