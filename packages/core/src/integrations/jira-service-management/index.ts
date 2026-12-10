import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type JiraServiceManagementAuth = {
  siteUrl: string
  email: string
  apiToken: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(auth: unknown): JiraServiceManagementAuth & { baseUrl: string; basicToken: string } {
  const props = customAuthProps<JiraServiceManagementAuth>(auth, 'Jira Service Management authentication')
  if (!props.siteUrl || !props.email || !props.apiToken) throw new Error('Site URL, email, and API token are required.')
  const siteUrl = normalizeAtlassianSiteUrl(props.siteUrl)
  return {
    ...props,
    siteUrl,
    baseUrl: `${siteUrl}/rest/servicedeskapi`,
    basicToken: btoa(`${props.email}:${props.apiToken}`),
  }
}

function normalizeAtlassianSiteUrl(value: unknown): string {
  const siteUrl = normalizePublicHttpsServiceUrl(value, 'Jira Service Management site URL')
  const url = new URL(siteUrl)
  if (!url.hostname.toLowerCase().endsWith('.atlassian.net')) {
    throw new Error('Jira Service Management site URL must be an Atlassian Cloud host ending in .atlassian.net.')
  }
  if (url.pathname !== '/') {
    throw new Error('Jira Service Management site URL must not include a path.')
  }
  return url.origin
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function capNumber(value: unknown, defaultValue: number, max: number): number {
  if (!hasValue(value)) return defaultValue
  const number = Number(value)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(max, Math.trunc(number)))
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && !value.length) continue
    cleaned[key] = value
  }
  return cleaned
}

function jsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${fieldName} must be a JSON object.`)
  return value as JsonObject
}

function jsonArray(value: unknown, fieldName: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (!Array.isArray(value)) throw new Error(`${fieldName} must be a JSON array.`)
  return value
}

async function jsmRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<JsonObject> {
  const credentials = getAuth(auth)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Basic ${credentials.basicToken}`,
  }
  if (body) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${credentials.baseUrl}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let parsed: JsonObject = {}
  if (text) {
    try {
      parsed = JSON.parse(text) as JsonObject
    } catch {
      parsed = { body: text }
    }
  }
  if (!response.ok) {
    throw new Error(`Jira Service Management API error (${response.status}): ${text || response.statusText}`)
  }
  return parsed
}

function pagedPath(path: string, props: JsonObject): string {
  const params = new URLSearchParams()
  addParam(params, 'start', props.start ?? 0)
  addParam(params, 'limit', capNumber(props.limit, 50, 100))
  addParam(params, 'expand', props.expand)
  return `${path}${queryString(params)}`
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Jira Service Management credentials by listing service desks.',
  requireAuth: true,
  props: {},
  async run(context) {
    return jsmRequest(context.auth, '/servicedesk?start=0&limit=1')
  },
})

const listServiceDesksAction = createAction({
  name: 'list_service_desks',
  displayName: 'List Service Desks',
  description: 'List Jira Service Management service desks.',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    return jsmRequest(context.auth, pagedPath('/servicedesk', context.propsValue as JsonObject))
  },
})

const getServiceDeskAction = createAction({
  name: 'get_service_desk',
  displayName: 'Get Service Desk',
  description: 'Get a service desk by ID or supported project identifier.',
  requireAuth: true,
  props: {
    serviceDeskId: Property.ShortText({ displayName: 'Service Desk ID Or Project Identifier', required: true }),
  },
  async run(context) {
    const { serviceDeskId } = context.propsValue as { serviceDeskId: string }
    return jsmRequest(context.auth, `/servicedesk/${encodeURIComponent(serviceDeskId)}`)
  },
})

const listRequestTypesAction = createAction({
  name: 'list_request_types',
  displayName: 'List Request Types',
  description: 'List request types, optionally scoped to one service desk.',
  requireAuth: true,
  props: {
    serviceDeskId: Property.ShortText({ displayName: 'Service Desk ID', required: false }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expansions.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const base = props.serviceDeskId ? `/servicedesk/${encodeURIComponent(String(props.serviceDeskId))}/requesttype` : '/requesttype'
    return jsmRequest(context.auth, pagedPath(base, props))
  },
})

const getRequestTypeFieldsAction = createAction({
  name: 'get_request_type_fields',
  displayName: 'Get Request Type Fields',
  description: 'Get fields required to create a customer request for a request type.',
  requireAuth: true,
  props: {
    serviceDeskId: Property.ShortText({ displayName: 'Service Desk ID', required: true }),
    requestTypeId: Property.ShortText({ displayName: 'Request Type ID', required: true }),
  },
  async run(context) {
    const { serviceDeskId, requestTypeId } = context.propsValue as { serviceDeskId: string; requestTypeId: string }
    return jsmRequest(context.auth, `/servicedesk/${encodeURIComponent(serviceDeskId)}/requesttype/${encodeURIComponent(requestTypeId)}/field`)
  },
})

function requestListPath(props: JsonObject): string {
  const params = new URLSearchParams()
  addParam(params, 'start', props.start ?? 0)
  addParam(params, 'limit', capNumber(props.limit, 50, 100))
  addParam(params, 'searchTerm', props.searchTerm)
  addParam(params, 'requestOwnership', props.requestOwnership)
  addParam(params, 'requestStatus', props.requestStatus)
  addParam(params, 'serviceDeskId', props.serviceDeskId)
  addParam(params, 'requestTypeId', props.requestTypeId)
  addParam(params, 'expand', props.expand)
  return `/request${queryString(params)}`
}

const listCustomerRequestsAction = createAction({
  name: 'list_customer_requests',
  displayName: 'List Customer Requests',
  description: 'List Jira Service Management customer requests with portal filters.',
  requireAuth: true,
  props: {
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: false }),
    requestOwnership: Property.StaticDropdown({
      displayName: 'Request Ownership',
      required: false,
      defaultValue: 'OWNED_REQUESTS',
      options: { options: [
        { label: 'Owned Requests', value: 'OWNED_REQUESTS' },
        { label: 'Requests Where User Is Participant', value: 'PARTICIPATED_REQUESTS' },
        { label: 'Requests Where User Is Approver', value: 'APPROVER_REQUESTS' },
        { label: 'All Requests', value: 'ALL_REQUESTS' },
      ] },
    }),
    requestStatus: Property.StaticDropdown({
      displayName: 'Request Status',
      required: false,
      options: { options: [{ label: 'Open', value: 'OPEN_REQUESTS' }, { label: 'Closed', value: 'CLOSED_REQUESTS' }, { label: 'Any', value: 'ALL_REQUESTS' }] },
    }),
    serviceDeskId: Property.ShortText({ displayName: 'Service Desk ID', required: false }),
    requestTypeId: Property.ShortText({ displayName: 'Request Type ID', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expansions such as serviceDesk,requestType,status,sla.', required: false }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    return jsmRequest(context.auth, requestListPath(context.propsValue as JsonObject))
  },
})

const createCustomerRequestAction = createAction({
  name: 'create_customer_request',
  displayName: 'Create Customer Request',
  description: 'Create a Jira Service Management customer request using service desk and request type IDs.',
  requireAuth: true,
  props: {
    serviceDeskId: Property.ShortText({ displayName: 'Service Desk ID', required: true }),
    requestTypeId: Property.ShortText({ displayName: 'Request Type ID', required: true }),
    requestFieldValues: Property.Json({ displayName: 'Request Field Values', description: 'JSON object keyed by Jira field IDs, for example summary and description.', required: true }),
    raiseOnBehalfOf: Property.ShortText({ displayName: 'Raise On Behalf Of Account ID', required: false }),
    requestParticipants: Property.Json({ displayName: 'Request Participant Account IDs', description: 'JSON array of account IDs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return jsmRequest(context.auth, '/request', 'POST', cleanObject({
      serviceDeskId: props.serviceDeskId,
      requestTypeId: props.requestTypeId,
      requestFieldValues: jsonObject(props.requestFieldValues, 'Request Field Values'),
      raiseOnBehalfOf: props.raiseOnBehalfOf,
      requestParticipants: jsonArray(props.requestParticipants, 'Request Participant Account IDs'),
    }))
  },
})

const getCustomerRequestAction = createAction({
  name: 'get_customer_request',
  displayName: 'Get Customer Request',
  description: 'Get a customer request by issue key or ID.',
  requireAuth: true,
  props: {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID Or Key', required: true }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  async run(context) {
    const { issueIdOrKey, expand } = context.propsValue as { issueIdOrKey: string; expand?: string }
    const params = new URLSearchParams()
    addParam(params, 'expand', expand)
    return jsmRequest(context.auth, `/request/${encodeURIComponent(issueIdOrKey)}${queryString(params)}`)
  },
})

const listRequestCommentsAction = createAction({
  name: 'list_request_comments',
  displayName: 'List Request Comments',
  description: 'List comments on a customer request.',
  requireAuth: true,
  props: {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID Or Key', required: true }),
    publicOnly: Property.Checkbox({ displayName: 'Public Only', required: false }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'public', props.publicOnly)
    addParam(params, 'start', props.start ?? 0)
    addParam(params, 'limit', capNumber(props.limit, 50, 100))
    return jsmRequest(context.auth, `/request/${encodeURIComponent(String(props.issueIdOrKey))}/comment${queryString(params)}`)
  },
})

const addRequestCommentAction = createAction({
  name: 'add_request_comment',
  displayName: 'Add Request Comment',
  description: 'Add a public customer-visible or internal/private comment to a customer request.',
  requireAuth: true,
  props: {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID Or Key', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', required: true }),
    publicComment: Property.Checkbox({ displayName: 'Public Comment', description: 'When false, creates an internal/private comment if the authenticated user has permission.', required: true, defaultValue: true }),
  },
  async run(context) {
    const { issueIdOrKey, body, publicComment } = context.propsValue as { issueIdOrKey: string; body: string; publicComment: boolean }
    return jsmRequest(context.auth, `/request/${encodeURIComponent(issueIdOrKey)}/comment`, 'POST', {
      body,
      public: publicComment,
    })
  },
})

const listCustomerTransitionsAction = createAction({
  name: 'list_customer_transitions',
  displayName: 'List Customer Transitions',
  description: 'List customer-visible transitions available for a request.',
  requireAuth: true,
  props: {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID Or Key', required: true }),
  },
  async run(context) {
    const { issueIdOrKey } = context.propsValue as { issueIdOrKey: string }
    return jsmRequest(context.auth, `/request/${encodeURIComponent(issueIdOrKey)}/transition`)
  },
})

const performCustomerTransitionAction = createAction({
  name: 'perform_customer_transition',
  displayName: 'Perform Customer Transition',
  description: 'Perform a customer-visible request transition by exact transition ID. Requires exact transition ID confirmation.',
  requireAuth: true,
  props: {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID Or Key', required: true }),
    transitionId: Property.ShortText({ displayName: 'Transition ID', required: true }),
    comment: Property.LongText({ displayName: 'Transition Comment', required: false }),
    confirmTransitionId: Property.ShortText({ displayName: 'Confirm Transition ID', description: 'Must exactly match Transition ID.', required: true }),
  },
  async run(context) {
    const { issueIdOrKey, transitionId, comment, confirmTransitionId } = context.propsValue as { issueIdOrKey: string; transitionId: string; comment?: string; confirmTransitionId: string }
    if (confirmTransitionId !== transitionId) throw new Error('Confirm Transition ID must exactly match Transition ID.')
    return jsmRequest(context.auth, `/request/${encodeURIComponent(issueIdOrKey)}/transition`, 'POST', cleanObject({
      id: transitionId,
      additionalComment: comment ? { body: comment } : undefined,
    }))
  },
})

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Jira Service Management organizations.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Optional customer account ID filter.', required: false }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams()
    addParam(params, 'accountId', props.accountId)
    addParam(params, 'start', props.start ?? 0)
    addParam(params, 'limit', capNumber(props.limit, 50, 100))
    return jsmRequest(context.auth, `/organization${queryString(params)}`)
  },
})

const createOrganizationAction = createAction({
  name: 'create_organization',
  displayName: 'Create Organization',
  description: 'Create a Jira Service Management organization.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as { name: string }
    return jsmRequest(context.auth, '/organization', 'POST', { name })
  },
})

const createCustomerAction = createAction({
  name: 'create_customer',
  displayName: 'Create Customer',
  description: 'Create a Jira Service Management customer.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: true }),
  },
  async run(context) {
    const { email, displayName } = context.propsValue as { email: string; displayName: string }
    return jsmRequest(context.auth, '/customer', 'POST', { email, displayName })
  },
})

const newOrUpdatedCustomerRequestTrigger = createTrigger({
  name: 'new_or_updated_customer_request',
  displayName: 'New or Updated Customer Request',
  description: 'Poll Jira Service Management customer requests and emit requests whose created/status timestamps changed since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    serviceDeskId: Property.ShortText({ displayName: 'Service Desk ID', required: false }),
    requestTypeId: Property.ShortText({ displayName: 'Request Type ID', required: false }),
    requestOwnership: Property.StaticDropdown({
      displayName: 'Request Ownership',
      required: false,
      defaultValue: 'ALL_REQUESTS',
      options: { options: [{ label: 'All Requests', value: 'ALL_REQUESTS' }, { label: 'Owned Requests', value: 'OWNED_REQUESTS' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 100.', required: false, defaultValue: 50 }),
  },
  sampleData: {
    issueKey: 'HELP-123',
    issueId: '10001',
    summary: 'VPN access needed',
    createdDate: { iso8601: '2026-06-21T12:00:00Z' },
    _dedupe_key: 'HELP-123:2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const cutoff = lastPoll ? new Date(lastPoll) : new Date(0)
    const now = new Date().toISOString()
    const result = await jsmRequest(context.auth, requestListPath({
      ...(context.propsValue as JsonObject),
      start: 0,
      expand: 'status,requestType,serviceDesk',
    }))
    await context.store.put('lastPoll', now)
    const values = Array.isArray(result.values) ? result.values as JsonObject[] : []
    return values
      .filter((request) => {
        const created = request.createdDate as JsonObject | undefined
        const currentStatus = request.currentStatus as JsonObject | undefined
        const statusDate = currentStatus?.statusDate as JsonObject | undefined
        const timestamp = String(statusDate?.iso8601 ?? created?.iso8601 ?? 0)
        return new Date(timestamp) > cutoff
      })
      .map((request) => {
        const created = request.createdDate as JsonObject | undefined
        const currentStatus = request.currentStatus as JsonObject | undefined
        const statusDate = currentStatus?.statusDate as JsonObject | undefined
        const timestamp = String(statusDate?.iso8601 ?? created?.iso8601 ?? now)
        return { ...request, _dedupe_key: `${request.issueKey ?? request.issueId ?? 'request'}:${timestamp}` }
      })
  },
})

export const jiraServiceManagement = createPiece({
  displayName: 'Jira Service Management',
  description: 'Service desks, customer requests, request comments, transitions, organizations, and customers',
  logoUrl: 'https://weavz.io/integrations/jira-service-management.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Jira Service Management Authentication',
    required: true,
    props: {
      siteUrl: Property.ShortText({
        displayName: 'Site URL',
        description: 'Your Atlassian site URL, for example https://example.atlassian.net.',
        required: true,
      }),
      email: Property.ShortText({ displayName: 'Email', description: 'Atlassian account email.', required: true }),
      apiToken: PieceAuth.SecretText({
        displayName: 'API Token',
        description: 'Atlassian API token used as the basic auth password.',
        required: true,
      }),
    },
  }),
  actions: [
    validateConnectionAction,
    listServiceDesksAction,
    getServiceDeskAction,
    listRequestTypesAction,
    getRequestTypeFieldsAction,
    listCustomerRequestsAction,
    createCustomerRequestAction,
    getCustomerRequestAction,
    listRequestCommentsAction,
    addRequestCommentAction,
    listCustomerTransitionsAction,
    performCustomerTransitionAction,
    listOrganizationsAction,
    createOrganizationAction,
    createCustomerAction,
  ],
  triggers: [newOrUpdatedCustomerRequestTrigger],
})
