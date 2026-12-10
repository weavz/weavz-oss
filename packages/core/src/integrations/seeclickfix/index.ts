import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type SeeClickFixAuth = { email?: string; password?: string; organizationId?: string }
type JsonObject = Record<string, unknown>
const BASE_URL = 'https://seeclickfix.com/api/v2'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function orgPrefix(auth: SeeClickFixAuth): string {
  const id = auth.organizationId?.trim()
  return id ? `/organizations/${encodeURIComponent(id)}` : ''
}

function authHeaders(auth: SeeClickFixAuth): Record<string, string> {
  return auth.email && auth.password ? { Authorization: `Basic ${btoa(`${auth.email}:${auth.password}`)}` } : {}
}

async function seeClickFixRequest(auth: SeeClickFixAuth, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(compactObject(options.query || {}))) url.searchParams.set(key, String(value))
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: { ...authHeaders(auth), ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`SeeClickFix API error (${response.status}): ${text || response.statusText}`)
  return data
}

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List public SeeClickFix issues with bounded filters. Details are opt-in.',
  requireAuth: false,
  props: {
    status: Property.ShortText({ displayName: 'Status', description: 'Comma-delimited statuses such as open,acknowledged,closed.', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    updatedAtAfter: Property.ShortText({ displayName: 'Updated At After', description: 'ISO 8601 timestamp.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    includeDetails: Property.Checkbox({ displayName: 'Include Details', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return seeClickFixRequest({}, '/issues', {
      query: compactObject({
        status: props.status,
        search: props.search,
        updated_at_after: props.updatedAtAfter,
        page: boundedNumber(props.page, 1, 1, 1000),
        per_page: boundedNumber(props.perPage, 20, 1, props.includeDetails ? 20 : 100),
        details: props.includeDetails === true,
      }),
    })
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get one SeeClickFix issue by ID.',
  requireAuth: false,
  props: { issueId: Property.Number({ displayName: 'Issue ID', required: true }) },
  async run(context) {
    const { issueId } = context.propsValue as { issueId: number }
    return seeClickFixRequest({}, `/issues/${issueId}`)
  },
})

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a SeeClickFix issue. Authentication is required by SeeClickFix for API v2 issue creation.',
  requireAuth: true,
  props: {
    summary: Property.ShortText({ displayName: 'Summary', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    lat: Property.ShortText({ displayName: 'Latitude', required: true }),
    lng: Property.ShortText({ displayName: 'Longitude', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
    requestTypeId: Property.Number({ displayName: 'Request Type ID', required: false }),
    reporterEmail: Property.ShortText({ displayName: 'Reporter Email', required: false }),
    answers: Property.Json({ displayName: 'Question Answers', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<SeeClickFixAuth>(context.auth, 'SeeClickFix authentication')
    const props = context.propsValue as JsonObject
    return seeClickFixRequest(auth, `${orgPrefix(auth)}/issues`, {
      method: 'POST',
      body: compactObject({ summary: props.summary, description: props.description, lat: props.lat, lng: props.lng, address: props.address, request_type_id: props.requestTypeId, reporter_email: props.reporterEmail, answers: props.answers }),
    })
  },
})

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to a SeeClickFix issue. Organization-scoped comments use the configured organization ID.',
  requireAuth: true,
  props: {
    issueId: Property.Number({ displayName: 'Issue ID', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: true }),
    internal: Property.Checkbox({ displayName: 'Internal Comment', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = customAuthProps<SeeClickFixAuth>(context.auth, 'SeeClickFix authentication')
    const { issueId, comment, internal } = context.propsValue as { issueId: number; comment: string; internal?: boolean }
    return seeClickFixRequest(auth, `${orgPrefix(auth)}/issues/${issueId}/comments`, { method: 'POST', body: compactObject({ comment, internal }) })
  },
})

const transitionIssueAction = createAction({
  name: 'transition_issue',
  displayName: 'Transition Issue',
  description: 'Transition a SeeClickFix issue status when the authenticated account is allowed.',
  requireAuth: true,
  props: {
    issueId: Property.Number({ displayName: 'Issue ID', required: true }),
    status: Property.StaticDropdown({ displayName: 'Status', required: true, options: { options: [
      { label: 'Open', value: 'open' },
      { label: 'Acknowledged', value: 'acknowledged' },
      { label: 'Closed', value: 'closed' },
      { label: 'Archived', value: 'archived' },
    ] } }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
  },
  async run(context) {
    const auth = customAuthProps<SeeClickFixAuth>(context.auth, 'SeeClickFix authentication')
    const { issueId, status, comment } = context.propsValue as { issueId: number; status: string; comment?: string }
    return seeClickFixRequest(auth, `${orgPrefix(auth)}/issues/${issueId}`, { method: 'PUT', body: compactObject({ status, comment }) })
  },
})

const updatedIssueTrigger = createTrigger({
  name: 'updated_issue',
  displayName: 'Updated Issue',
  description: 'Poll public SeeClickFix issues updated since the last run. First run stores a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  sampleData: { id: 123, status: 'Open', summary: 'Pothole', updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('seeclickfix:lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('seeclickfix:lastPoll') },
  async run(context) {
    const lastPoll = await context.store.get<string>('seeclickfix:lastPoll')
    const nextPoll = new Date().toISOString()
    if (!lastPoll) {
      await context.store.put('seeclickfix:lastPoll', nextPoll)
      return []
    }
    const { status, search } = context.propsValue as { status?: string; search?: string }
    const result = await seeClickFixRequest({}, '/issues', { query: compactObject({ status, search, updated_at_after: lastPoll, sort: 'updated_at', sort_direction: 'ASC', per_page: 100 }) }) as JsonObject
    await context.store.put('seeclickfix:lastPoll', nextPoll)
    return Array.isArray(result.issues) ? result.issues : []
  },
})

export const seeclickfix = createPiece({
  displayName: 'SeeClickFix',
  description: 'Track and manage public and organization-scoped SeeClickFix 311 issues.',
  logoUrl: 'https://weavz.io/integrations/seeclickfix.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.CustomAuth({
    displayName: 'SeeClickFix Organization User',
    description: 'Optional Basic Auth credentials for creating/updating issues. Organization ID scopes actions to API v2 for Organizations.',
    required: true,
    props: {
      email: Property.ShortText({ displayName: 'Email', required: false }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: false }),
      organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
    },
  }),
  actions: [listIssuesAction, getIssueAction, createIssueAction, addCommentAction, transitionIssueAction],
  triggers: [updatedIssueTrigger],
})
