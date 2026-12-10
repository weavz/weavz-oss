import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type CredlyAuth = { token: string; organizationId: string; baseUrl?: string }

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function authPath(auth: CredlyAuth, path: string) {
  const root = (auth.baseUrl || 'https://api.credly.com').replace(/\/+$/, '')
  return `${root}/v1/organizations/${encodeURIComponent(auth.organizationId)}${path}`
}

async function credlyRequest(auth: CredlyAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(authPath(auth, path), {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${auth.token}:`)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Credly API error (${response.status}): ${text}`)
  return data
}

function badgeQuery(props: Record<string, unknown>) {
  const params = new URLSearchParams()
  if (props.page) params.set('page', String(props.page))
  if (props.per) params.set('per', String(props.per))
  if (props.email) params.set('filter[email]', String(props.email))
  if (props.badgeTemplateId) params.set('filter[badge_template_id]', String(props.badgeTemplateId))
  if (props.state) params.set('filter[state]', String(props.state))
  if (props.sort) params.set('sort', String(props.sort))
  return params.toString() ? `?${params}` : ''
}

const listIssuedBadgesAction = createAction({
  name: 'list_issued_badges',
  displayName: 'List Issued Badges',
  description: 'List issued Credly badges for the configured organization.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    email: Property.ShortText({ displayName: 'Recipient Email', required: false }),
    badgeTemplateId: Property.ShortText({ displayName: 'Badge Template ID', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'For example -issued_at.', required: false }),
  },
  async run(context) {
    return credlyRequest(context.auth as unknown as CredlyAuth, `/badges${badgeQuery(context.propsValue as Record<string, unknown>)}`)
  },
})

const getIssuedBadgeAction = createAction({
  name: 'get_issued_badge',
  displayName: 'Get Issued Badge',
  description: 'Get a single Credly issued badge by ID.',
  requireAuth: true,
  props: { badgeId: Property.ShortText({ displayName: 'Badge ID', required: true }) },
  async run(context) {
    const { badgeId } = context.propsValue as { badgeId: string }
    return credlyRequest(context.auth as unknown as CredlyAuth, `/badges/${badgeId}`)
  },
})

const issueBadgeAction = createAction({
  name: 'issue_badge',
  displayName: 'Issue Badge',
  description: 'Issue a Credly badge to one recipient.',
  requireAuth: true,
  props: {
    badgeTemplateId: Property.ShortText({ displayName: 'Badge Template ID', required: true }),
    recipientEmail: Property.ShortText({ displayName: 'Recipient Email', required: true }),
    issuedToFirstName: Property.ShortText({ displayName: 'Recipient First Name', required: true }),
    issuedToLastName: Property.ShortText({ displayName: 'Recipient Last Name', required: true }),
    issuedAt: Property.ShortText({ displayName: 'Issued At', description: 'ISO date or datetime.', required: false }),
    expiresAt: Property.ShortText({ displayName: 'Expires At', description: 'ISO date or datetime.', required: false }),
    suppressBadgeNotificationEmail: Property.Checkbox({ displayName: 'Suppress Credly Email', required: false }),
    evidence: Property.Json({ displayName: 'Evidence', description: 'Optional Credly evidence object or array.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Extra issued-badge fields supported by Credly.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const body: Record<string, unknown> = {
      badge_template_id: props.badgeTemplateId,
      recipient_email: props.recipientEmail,
      issued_to_first_name: props.issuedToFirstName,
      issued_to_last_name: props.issuedToLastName,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }
    if (props.issuedAt) body.issued_at = props.issuedAt
    if (props.expiresAt) body.expires_at = props.expiresAt
    if (props.suppressBadgeNotificationEmail !== undefined) body.suppress_badge_notification_email = props.suppressBadgeNotificationEmail
    if (props.evidence) body.evidence = typeof props.evidence === 'string' ? JSON.parse(props.evidence as string) : props.evidence
    return credlyRequest(context.auth as unknown as CredlyAuth, '/badges', 'POST', body)
  },
})

const updateIssuedBadgeAction = createAction({
  name: 'update_issued_badge',
  displayName: 'Update Issued Badge',
  description: 'Update an issued Credly badge with supported fields such as expiration or evidence.',
  requireAuth: true,
  props: { badgeId: Property.ShortText({ displayName: 'Badge ID', required: true }), fields: Property.Json({ displayName: 'Fields', required: true }) },
  async run(context) {
    const { badgeId, fields } = context.propsValue as { badgeId: string; fields: unknown }
    return credlyRequest(context.auth as unknown as CredlyAuth, `/badges/${badgeId}`, 'PUT', jsonObject(fields, 'Fields'))
  },
})

const revokeIssuedBadgeAction = createAction({
  name: 'revoke_issued_badge',
  displayName: 'Revoke Issued Badge',
  description: 'Revoke or delete an issued Credly badge.',
  requireAuth: true,
  props: { badgeId: Property.ShortText({ displayName: 'Badge ID', required: true }) },
  async run(context) {
    const { badgeId } = context.propsValue as { badgeId: string }
    return credlyRequest(context.auth as unknown as CredlyAuth, `/badges/${badgeId}`, 'DELETE')
  },
})

const listBadgeTemplatesAction = createAction({
  name: 'list_badge_templates',
  displayName: 'List Badge Templates',
  description: 'List Credly badge templates for the configured organization.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    per: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
  },
  async run(context) {
    const { page, per, query } = context.propsValue as { page?: number; per?: number; query?: string }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (per) params.set('per', String(per))
    if (query) params.set('filter[name]', query)
    return credlyRequest(context.auth as unknown as CredlyAuth, `/badge_templates${params.toString() ? `?${params}` : ''}`)
  },
})

const getBadgeTemplateAction = createAction({
  name: 'get_badge_template',
  displayName: 'Get Badge Template',
  description: 'Get one Credly badge template by ID.',
  requireAuth: true,
  props: { badgeTemplateId: Property.ShortText({ displayName: 'Badge Template ID', required: true }) },
  async run(context) {
    const { badgeTemplateId } = context.propsValue as { badgeTemplateId: string }
    return credlyRequest(context.auth as unknown as CredlyAuth, `/badge_templates/${badgeTemplateId}`)
  },
})

export const credly = createPiece({
  displayName: 'Credly',
  description: 'Digital badge issuing and credential management by Pearson',
  logoUrl: 'https://weavz.io/integrations/credly.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Credly organization token authentication.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'Organization API Token', required: true }),
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
      baseUrl: Property.StaticDropdown({ displayName: 'Environment', required: false, defaultValue: 'https://api.credly.com', options: { options: [
        { label: 'Production', value: 'https://api.credly.com' },
        { label: 'Sandbox', value: 'https://sandbox-api.credly.com' },
      ] } }),
    },
  }),
  actions: [listIssuedBadgesAction, getIssuedBadgeAction, issueBadgeAction, updateIssuedBadgeAction, revokeIssuedBadgeAction, listBadgeTemplatesAction, getBadgeTemplateAction],
  triggers: [],
})
