import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://grade.us/api/v4'

async function gradeUsRequest(apiKey: string, path: string, options: {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: Record<string, unknown>
} = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const response = await fetch(`${BASE_URL}${path}${params.size ? `?${params}` : ''}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: apiKey,
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`Grade.us API error (${response.status}): ${await response.text()}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text) : {}
}

const profileIdProp = Property.ShortText({ displayName: 'Profile ID', required: true })
const linkIdProp = Property.ShortText({ displayName: 'Link ID', required: true })
const recipientIdProp = Property.ShortText({ displayName: 'Recipient ID', required: true })

const listProfiles = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List Grade.us profiles.',
  requireAuth: true,
  props: {},
  async run(context) {
    return gradeUsRequest(context.auth as unknown as string, '/profiles/')
  },
})

const getProfile = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Retrieve one Grade.us profile.',
  requireAuth: true,
  props: { profileId: profileIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}`)
  },
})

const createProfile = createAction({
  name: 'create_profile',
  displayName: 'Create Profile',
  description: 'Create a Grade.us profile. Optionally use provider defaults.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Profile Body', required: true }),
    withDefaults: Property.Checkbox({ displayName: 'With Defaults', required: false, defaultValue: false }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { body: Record<string, unknown>; withDefaults?: boolean }
    return gradeUsRequest(context.auth as unknown as string, p.withDefaults ? '/profiles/with_defaults' : '/profiles/', { method: 'POST', body: p.body })
  },
})

const updateProfile = createAction({
  name: 'update_profile',
  displayName: 'Update Profile',
  description: 'Update a Grade.us profile.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    body: Property.Json({ displayName: 'Profile Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}`, { method: 'PATCH', body: p.body })
  },
})

const deleteProfile = createAction({
  name: 'delete_profile',
  displayName: 'Delete Profile',
  description: 'Delete a Grade.us profile.',
  requireAuth: true,
  props: { profileId: profileIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}`, { method: 'DELETE' })
  },
})

const findLocationCandidates = createAction({
  name: 'find_location_candidates',
  displayName: 'Find Location Candidates',
  description: 'Ask Grade.us to find local-listing location candidates for a profile.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    body: Property.Json({ displayName: 'Search Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/find_location_candidates`, { method: 'POST', body: p.body })
  },
})

const addLocationCandidates = createAction({
  name: 'add_location_candidates',
  displayName: 'Add Location Candidates',
  description: 'Add selected local-listing location candidates to a Grade.us profile.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    body: Property.Json({ displayName: 'Candidates Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/add_location_candidates`, { method: 'POST', body: p.body })
  },
})

const listReviews = createAction({
  name: 'list_reviews',
  displayName: 'List Reviews',
  description: 'List reviews for a Grade.us profile.',
  requireAuth: true,
  props: { profileId: profileIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/reviews/`)
  },
})

const listLinks = createAction({
  name: 'list_links',
  displayName: 'List Review Links',
  description: 'List review links for a Grade.us profile.',
  requireAuth: true,
  props: { profileId: profileIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/links`)
  },
})

const createLink = createAction({
  name: 'create_link',
  displayName: 'Create Review Link',
  description: 'Create a Grade.us review link for a profile.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    body: Property.Json({ displayName: 'Link Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/links`, { method: 'POST', body: p.body })
  },
})

const updateLink = createAction({
  name: 'update_link',
  displayName: 'Update Review Link',
  description: 'Update a Grade.us review link.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    linkId: linkIdProp,
    body: Property.Json({ displayName: 'Link Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; linkId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/links/${encodeURIComponent(p.linkId)}`, { method: 'PATCH', body: p.body })
  },
})

const deleteLink = createAction({
  name: 'delete_link',
  displayName: 'Delete Review Link',
  description: 'Delete a Grade.us review link.',
  requireAuth: true,
  props: { profileId: profileIdProp, linkId: linkIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; linkId: string }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/links/${encodeURIComponent(p.linkId)}`, { method: 'DELETE' })
  },
})

const createRecipient = createAction({
  name: 'create_recipient',
  displayName: 'Create Recipient',
  description: 'Create a Grade.us recipient for review request campaigns.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    body: Property.Json({ displayName: 'Recipient Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/recipients/`, { method: 'POST', body: p.body })
  },
})

const enqueueRecipients = createAction({
  name: 'enqueue_recipients',
  displayName: 'Enqueue Recipients',
  description: 'Enqueue Grade.us recipients for creation and review request delivery.',
  requireAuth: true,
  props: {
    profileId: profileIdProp,
    body: Property.Json({ displayName: 'Recipients Body', required: true }),
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; body: Record<string, unknown> }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/recipients/enqueue`, { method: 'POST', body: p.body })
  },
})

const getRecipient = createAction({
  name: 'get_recipient',
  displayName: 'Get Recipient',
  description: 'Retrieve one Grade.us recipient.',
  requireAuth: true,
  props: { profileId: profileIdProp, recipientId: recipientIdProp },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string; recipientId: string }
    return gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/recipients/${encodeURIComponent(p.recipientId)}`)
  },
})

const newReview = createTrigger({
  name: 'new_review',
  displayName: 'New Review',
  description: 'Polls Grade.us profile reviews and emits reviews created since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { profileId: profileIdProp },
  sampleData: { id: 123, rating: 5, review: 'Great service', created_at: '2026-06-22T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const p = context.propsValue as unknown as { profileId: string }
    const lastPoll = (await context.store.get<string>('lastPoll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const result = await gradeUsRequest(context.auth as unknown as string, `/profiles/${encodeURIComponent(p.profileId)}/reviews/`) as { reviews?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> }
    await context.store.put('lastPoll', now)
    const reviews = result.reviews ?? result.data ?? []
    return reviews.filter(review => String(review.created_at ?? review.date ?? review.updated_at ?? '') > lastPoll)
  },
})

export const gradeUs = createPiece({
  displayName: 'Grade.us',
  description: 'Manage Grade.us profiles, local listing candidates, review links, reviews, and review request recipients.',
  logoUrl: 'https://weavz.io/integrations/grade-us.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'Authorization Header',
    description: 'Grade.us API authorization header value as issued by Grade.us.',
    required: true,
  }),
  actions: [listProfiles, getProfile, createProfile, updateProfile, deleteProfile, findLocationCandidates, addLocationCandidates, listReviews, listLinks, createLink, updateLink, deleteLink, createRecipient, enqueueRecipients, getRecipient],
  triggers: [newReview],
})
