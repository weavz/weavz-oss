import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.podium.com/v4'

async function podiumRequest(token: string, path: string, options: {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  repeatedQuery?: Record<string, string[] | undefined>
  body?: Record<string, unknown>
} = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  for (const [key, values] of Object.entries(options.repeatedQuery ?? {})) {
    for (const value of values ?? []) params.append(key, value)
  }
  const response = await fetch(`${BASE_URL}${path}${params.size ? `?${params}` : ''}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`Podium API error (${response.status}): ${await response.text()}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text) : {}
}

const reviewUidProp = Property.ShortText({ displayName: 'Review UID', required: true })

const listReviews = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'List Podium reviews with optional location and pagination filters.',
  requireAuth: true,
  props: {
    locationUid: Property.ShortText({ displayName: 'Location UID', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { locationUid?: string; cursor?: string; limit?: number }
    return podiumRequest(context.auth as unknown as string, '/reviews', { query: { locationUid: p.locationUid, cursor: p.cursor, limit: p.limit } })
  },
})

const getReview = createAction({
  name: 'get_review',
  displayName: 'Get Review',
  description: 'Retrieve one Podium review by UID.',
  requireAuth: true,
  props: { reviewUid: reviewUidProp },
  async run(context) {
    const p = context.propsValue as unknown as { reviewUid: string }
    return podiumRequest(context.auth as unknown as string, `/reviews/${encodeURIComponent(p.reviewUid)}`)
  },
})

const listReviewInvites = createAction({
  name: 'list_review_invites',
  displayName: 'List Review Invites',
  description: 'List Podium review invitations.',
  requireAuth: true,
  props: {
    locationUid: Property.ShortText({ displayName: 'Location UID', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { locationUid?: string; cursor?: string; limit?: number }
    return podiumRequest(context.auth as unknown as string, '/reviews/invites', { query: { locationUid: p.locationUid, cursor: p.cursor, limit: p.limit } })
  },
})

const createReviewInvite = createAction({
  name: 'create_review_invite',
  displayName: 'Create Review Invite',
  description: 'Create a Podium review invitation.',
  requireAuth: true,
  props: {
    invite: Property.Json({ displayName: 'Invite Body', description: 'Official Podium review invitation request body.', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { invite: Record<string, unknown> }
    return podiumRequest(context.auth as unknown as string, '/reviews/invites', { method: 'POST', body: p.invite })
  },
})

const getReviewInvite = createAction({
  name: 'get_review_invite',
  displayName: 'Get Review Invite',
  description: 'Retrieve a Podium review invitation by UID.',
  requireAuth: true,
  props: { inviteUid: Property.ShortText({ displayName: 'Invite UID', required: true }) },
  async run(context) {
    const p = context.propsValue as unknown as { inviteUid: string }
    return podiumRequest(context.auth as unknown as string, `/reviews/invites/${encodeURIComponent(p.inviteUid)}`)
  },
})

const listReviewResponses = createAction({
  name: 'list_review_responses',
  displayName: 'List Review Responses',
  description: 'List responses for a Podium review.',
  requireAuth: true,
  props: { reviewUid: reviewUidProp },
  async run(context) {
    const p = context.propsValue as unknown as { reviewUid: string }
    return podiumRequest(context.auth as unknown as string, `/reviews/${encodeURIComponent(p.reviewUid)}/responses`)
  },
})

const createReviewResponse = createAction({
  name: 'create_review_response',
  displayName: 'Create Review Response',
  description: 'Reply to a Podium review.',
  requireAuth: true,
  props: {
    reviewUid: reviewUidProp,
    body: Property.LongText({ displayName: 'Response Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { reviewUid: string; body: string }
    return podiumRequest(context.auth as unknown as string, `/reviews/${encodeURIComponent(p.reviewUid)}/responses`, { method: 'POST', body: { body: p.body } })
  },
})

const updateReviewResponse = createAction({
  name: 'update_review_response',
  displayName: 'Update Review Response',
  description: 'Update a response on a Podium review.',
  requireAuth: true,
  props: {
    reviewUid: reviewUidProp,
    responseUid: Property.ShortText({ displayName: 'Response UID', required: true }),
    body: Property.LongText({ displayName: 'Response Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { reviewUid: string; responseUid: string; body: string }
    return podiumRequest(context.auth as unknown as string, `/reviews/${encodeURIComponent(p.reviewUid)}/responses/${encodeURIComponent(p.responseUid)}`, { method: 'PATCH', body: { body: p.body } })
  },
})

const getReviewSitesSummary = createAction({
  name: 'get_review_sites_summary',
  displayName: 'Get Review Sites Summary',
  description: 'Retrieve Podium review-site summary metrics for one or more locations.',
  requireAuth: true,
  props: {
    locationUids: Property.ShortText({ displayName: 'Location UIDs', description: 'Comma-separated location UIDs.', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { locationUids: string }
    return podiumRequest(context.auth as unknown as string, '/reviews/sites/summary', {
      repeatedQuery: { 'locationUids[]': p.locationUids.split(',').map(uid => uid.trim()).filter(Boolean) },
    })
  },
})

const newReview = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Polls Podium reviews and emits reviews published since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    locationUid: Property.ShortText({ displayName: 'Location UID', required: false }),
  },
  sampleData: { uid: '00000000-0000-0000-0000-000000000000', rating: 5, body: 'Great experience', publishDate: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const p = context.propsValue as unknown as { locationUid?: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await podiumRequest(context.auth as unknown as string, '/reviews', { query: { locationUid: p.locationUid, limit: 100 } }) as { data?: Array<Record<string, unknown>> }
    await context.store.put('lastPoll', now)
    return (result.data ?? []).filter(review => String(review.publishDate ?? review.createdAt ?? review.updatedAt ?? '') > lastPoll)
  },
})

export const podium = createPiece({
  displayName: 'Podium',
  description: 'Manage Podium reviews, review invites, and review responses.',
  logoUrl: 'https://weavz.io/integrations/podium.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.OAuth2({
    displayName: 'Podium OAuth2',
    description: 'Connect Podium with OAuth2 review scopes.',
    required: true,
    props: {},
    authUrl: 'https://api.podium.com/oauth/authorize',
    tokenUrl: 'https://api.podium.com/oauth/token',
    scope: ['read_reviews', 'write_reviews'],
  } as any),
  actions: [listReviews, getReview, listReviewInvites, createReviewInvite, getReviewInvite, listReviewResponses, createReviewResponse, updateReviewResponse, getReviewSitesSummary],
  triggers: [newReview],
})
