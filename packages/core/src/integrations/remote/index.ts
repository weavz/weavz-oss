import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps, oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type RemoteApiTokenAuth = {
  apiToken: string
  environment?: 'production' | 'sandbox'
}

type RemoteConnection = {
  token: string
  baseUrl: string
}

const REMOTE_PRODUCTION_BASE_URL = 'https://gateway.remote.com'
const REMOTE_SANDBOX_BASE_URL = 'https://gateway.remote-sandbox.com'

const HTTP_METHOD_OPTIONS = [
  { label: 'GET', value: 'GET' },
  { label: 'POST', value: 'POST' },
  { label: 'PATCH', value: 'PATCH' },
  { label: 'PUT', value: 'PUT' },
  { label: 'DELETE', value: 'DELETE' },
]

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function normalizeApiPath(path: unknown): string {
  const value = String(path ?? '').trim()
  if (!value.startsWith('/')) throw new Error('Remote API path must start with /v1/.')
  if (value.includes('://')) throw new Error('Remote API path must be relative.')
  if (value !== '/v1' && !value.startsWith('/v1/')) throw new Error('Remote API path must stay under /v1/.')
  return value
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function requireConfirmation(value: unknown, action: string): void {
  if (value !== true) throw new Error(`Confirm ${action} before running this action.`)
}

function getRemoteConnection(auth: unknown): RemoteConnection {
  if (auth && typeof auth === 'object' && 'access_token' in auth) {
    return {
      token: oauthAccessToken(auth, 'Remote OAuth access token'),
      baseUrl: REMOTE_PRODUCTION_BASE_URL,
    }
  }

  const props = customAuthProps<RemoteApiTokenAuth>(auth, 'Remote API token authentication')
  const token = String(props.apiToken ?? '').trim()
  if (!token) throw new Error('Remote API token is required.')
  const useSandbox = props.environment === 'sandbox' || token.startsWith('ra_test_')
  return {
    token,
    baseUrl: useSandbox ? REMOTE_SANDBOX_BASE_URL : REMOTE_PRODUCTION_BASE_URL,
  }
}

async function readRemoteResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function remoteRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: string
    query?: JsonObject
    body?: JsonObject
  } = {},
): Promise<T> {
  const connection = getRemoteConnection(auth)
  const url = new URL(`${connection.baseUrl}${normalizeApiPath(path)}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${connection.token}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readRemoteResponse(response)
  if (!response.ok) {
    throw new Error(`Remote API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const remoteOAuth = PieceAuth.OAuth2({
  displayName: 'Remote OAuth2',
  description: 'Connect Remote with the hosted OAuth2 authorization-code flow.',
  required: true,
  authUrl: 'https://gateway.remote.com/auth/oauth2/authorize',
  tokenUrl: 'https://gateway.remote.com/auth/oauth2/token',
  scope: ['https://gateway.remote.com/company.manage'],
})

const remoteApiTokenAuth = PieceAuth.CustomAuth({
  displayName: 'Remote API Token',
  description: 'Use a Remote customer API token. Sandbox tokens that start with ra_test_ use the sandbox gateway.',
  required: true,
  props: {
    apiToken: PieceAuth.SecretText({
      displayName: 'API Token',
      description: 'Remote customer API token.',
      required: true,
    }),
    environment: Property.StaticDropdown({
      displayName: 'Environment',
      required: false,
      defaultValue: 'production',
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Sandbox', value: 'sandbox' },
        ],
      },
    }),
  },
})

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Show the entities controllable by the current Remote token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return remoteRequest(context.auth, '/v1/identity/current')
  },
})

const listCountriesAction = createAction({
  name: 'list_countries',
  displayName: 'List Countries',
  description: 'List countries supported by the Remote API.',
  requireAuth: true,
  props: {},
  async run(context) {
    return remoteRequest(context.auth, '/v1/countries')
  },
})

const listEmploymentsAction = createAction({
  name: 'list_employments',
  displayName: 'List Employments',
  description: 'List Remote employments except deleted records.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
    company_id: Property.ShortText({ displayName: 'Company ID', required: false }),
    employment_status: Property.ShortText({ displayName: 'Employment Status', required: false }),
    employment_lifecycle_stage: Property.ShortText({ displayName: 'Employment Lifecycle Stage', required: false }),
    external_id: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return remoteRequest(context.auth, '/v1/employments', {
      query: compact({
        page: props.page,
        page_size: props.page_size,
        company_id: props.company_id,
        employment_status: props.employment_status,
        employment_lifecycle_stage: props.employment_lifecycle_stage,
        external_id: props.external_id,
      }),
    })
  },
})

const getEmploymentAction = createAction({
  name: 'get_employment',
  displayName: 'Get Employment',
  description: 'Show all information for one Remote employment.',
  requireAuth: true,
  props: {
    employment_id: Property.ShortText({ displayName: 'Employment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return remoteRequest(context.auth, `/v1/employments/${encodeSegment(props.employment_id)}`)
  },
})

const updateEmploymentAction = createAction({
  name: 'update_employment',
  displayName: 'Update Employment',
  description: 'Update Remote employment fields that the API permits for the current employment status.',
  requireAuth: true,
  props: {
    employment_id: Property.ShortText({ displayName: 'Employment ID', required: true }),
    work_email: Property.ShortText({ displayName: 'Work Email', required: false }),
    manager_id: Property.ShortText({ displayName: 'Manager ID', required: false }),
    external_id: Property.ShortText({ displayName: 'External ID', required: false }),
    emergency_contact_details: Property.Json({ displayName: 'Emergency Contact Details', required: false }),
    address_details: Property.Json({ displayName: 'Address Details', required: false }),
    personal_details: Property.Json({ displayName: 'Personal Details', required: false }),
    basic_information: Property.Json({ displayName: 'Basic Information', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Employment Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'the employment update')
    const body = compact({
      work_email: props.work_email,
      manager_id: props.manager_id,
      external_id: props.external_id,
      emergency_contact_details: parseJsonObject(props.emergency_contact_details, 'Emergency contact details'),
      address_details: parseJsonObject(props.address_details, 'Address details'),
      personal_details: parseJsonObject(props.personal_details, 'Personal details'),
      basic_information: parseJsonObject(props.basic_information, 'Basic information'),
    })
    if (Object.keys(body).length === 0) throw new Error('Provide at least one field to update.')
    return remoteRequest(context.auth, `/v1/employments/${encodeSegment(props.employment_id)}`, { method: 'PATCH', body })
  },
})

const inviteEmploymentAction = createAction({
  name: 'invite_employment',
  displayName: 'Invite Employment',
  description: 'Invite an employment to start Remote self-enrollment.',
  requireAuth: true,
  props: {
    employment_id: Property.ShortText({ displayName: 'Employment ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Invite', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'the employment invite')
    return remoteRequest(context.auth, `/v1/employments/${encodeSegment(props.employment_id)}/invite`, { method: 'POST' })
  },
})

const cancelOnboardingAction = createAction({
  name: 'cancel_onboarding',
  displayName: 'Cancel Onboarding',
  description: 'Cancel onboarding for an eligible Remote employment before contract signature.',
  requireAuth: true,
  props: {
    employment_id: Property.ShortText({ displayName: 'Employment ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Onboarding Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'Remote onboarding cancellation')
    return remoteRequest(context.auth, `/v1/cancel-onboarding/${encodeSegment(props.employment_id)}`, { method: 'POST' })
  },
})

const listTimeOffAction = createAction({
  name: 'list_time_off',
  displayName: 'List Time Off',
  description: 'List Remote time off records.',
  requireAuth: true,
  props: {
    employment_id: Property.ShortText({ displayName: 'Employment ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    from: Property.ShortText({ displayName: 'From Date', description: 'ISO date or datetime.', required: false }),
    to: Property.ShortText({ displayName: 'To Date', description: 'ISO date or datetime.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return remoteRequest(context.auth, '/v1/timeoff', {
      query: compact({
        employment_id: props.employment_id,
        status: props.status,
        from: props.from,
        to: props.to,
        page: props.page,
        page_size: props.page_size,
      }),
    })
  },
})

const getTimeOffAction = createAction({
  name: 'get_time_off',
  displayName: 'Get Time Off',
  description: 'Show one Remote time off record.',
  requireAuth: true,
  props: {
    timeoff_id: Property.ShortText({ displayName: 'Time Off ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return remoteRequest(context.auth, `/v1/timeoff/${encodeSegment(props.timeoff_id)}`)
  },
})

const createTimeOffAction = createAction({
  name: 'create_time_off',
  displayName: 'Create Time Off',
  description: 'Create a Remote time off record with the documented API payload.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Time Off Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = parseJsonObject(props.body, 'Time off payload')
    return remoteRequest(context.auth, '/v1/timeoff', { method: 'POST', body })
  },
})

const approveTimeOffAction = createAction({
  name: 'approve_time_off',
  displayName: 'Approve Time Off',
  description: 'Approve a requested Remote time off record.',
  requireAuth: true,
  props: {
    timeoff_id: Property.ShortText({ displayName: 'Time Off ID', required: true }),
    approver_id: Property.ShortText({ displayName: 'Approver ID', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Approval', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'time off approval')
    return remoteRequest(context.auth, `/v1/timeoff/${encodeSegment(props.timeoff_id)}/approve`, {
      method: 'POST',
      body: compact({ approver_id: props.approver_id }),
    })
  },
})

const declineTimeOffAction = createAction({
  name: 'decline_time_off',
  displayName: 'Decline Time Off',
  description: 'Decline a requested Remote time off record.',
  requireAuth: true,
  props: {
    timeoff_id: Property.ShortText({ displayName: 'Time Off ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Decline', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'time off decline')
    return remoteRequest(context.auth, `/v1/timeoff/${encodeSegment(props.timeoff_id)}/decline`, {
      method: 'POST',
      body: compact({ reason: props.reason }),
    })
  },
})

const cancelTimeOffAction = createAction({
  name: 'cancel_time_off',
  displayName: 'Cancel Time Off',
  description: 'Cancel an approved Remote time off record.',
  requireAuth: true,
  props: {
    timeoff_id: Property.ShortText({ displayName: 'Time Off ID', required: true }),
    reason: Property.LongText({ displayName: 'Reason', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'time off cancellation')
    return remoteRequest(context.auth, `/v1/timeoff/${encodeSegment(props.timeoff_id)}/cancel`, {
      method: 'POST',
      body: compact({ reason: props.reason }),
    })
  },
})

const listWebhookCallbacksAction = createAction({
  name: 'list_webhook_callbacks',
  displayName: 'List Webhook Callbacks',
  description: 'List Remote webhook callbacks for a company.',
  requireAuth: true,
  props: {
    company_id: Property.ShortText({ displayName: 'Company ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return remoteRequest(context.auth, `/v1/companies/${encodeSegment(props.company_id)}/webhook-callbacks`)
  },
})

const createWebhookCallbackAction = createAction({
  name: 'create_webhook_callback',
  displayName: 'Create Webhook Callback',
  description: 'Register a Remote webhook callback for selected event names.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    subscribed_events: Property.LongText({
      displayName: 'Subscribed Events',
      description: 'Comma-separated Remote webhook event names.',
      required: true,
    }),
    company_id: Property.ShortText({ displayName: 'Company ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const subscribedEvents = toStringArray(props.subscribed_events)
    if (subscribedEvents.length === 0) throw new Error('Provide at least one webhook event name.')
    return remoteRequest(context.auth, '/v1/webhook-callbacks', {
      method: 'POST',
      body: compact({
        url: props.url,
        subscribed_events: subscribedEvents,
        company_id: props.company_id,
      }),
    })
  },
})

const deleteWebhookCallbackAction = createAction({
  name: 'delete_webhook_callback',
  displayName: 'Delete Webhook Callback',
  description: 'Delete a Remote webhook callback.',
  requireAuth: true,
  props: {
    webhook_callback_id: Property.ShortText({ displayName: 'Webhook Callback ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirmation(props.confirm, 'webhook callback deletion')
    return remoteRequest(context.auth, `/v1/webhook-callbacks/${encodeSegment(props.webhook_callback_id)}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a scoped custom call to the Remote /v1 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, options: { options: HTTP_METHOD_OPTIONS } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under /v1, for example /v1/employments.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Non-GET Call', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET')
    if (method !== 'GET') requireConfirmation(props.confirm, `custom ${method} API call`)
    return remoteRequest(context.auth, String(props.path), {
      method,
      body: method === 'GET' ? undefined : parseJsonObject(props.body, 'Body'),
    })
  },
})

function remoteEventType(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const record = body as JsonObject
  return String(record.event_type ?? record.type ?? record.event ?? '').trim()
}

function remoteWebhookTrigger(name: string, displayName: string, eventTypes: string[], sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Receive Remote webhook payloads for ${eventTypes.join(', ')}.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const body = context.payload.body
      const actualType = remoteEventType(body)
      if (!actualType || eventTypes.includes(actualType)) return [body]
      return []
    },
  })
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive any Remote webhook payload. Register the callback URL in Remote with the Create Webhook Callback action.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    event_type: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
  },
  sampleData: { event_type: 'timeoff.requested', timeoff_id: 'timeoff_123' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const expectedType = String(props.event_type ?? '').trim()
    const actualType = remoteEventType(context.payload.body)
    if (!expectedType || actualType === expectedType) return [context.payload.body]
    return []
  },
})

const timeOffRequestedTrigger = remoteWebhookTrigger(
  'time_off_requested',
  'Time Off Requested',
  ['timeoff.requested'],
  { event_type: 'timeoff.requested', timeoff_id: 'timeoff_123', employment_id: 'emp_123' },
)

const employmentOnboardingCancelledTrigger = remoteWebhookTrigger(
  'employment_onboarding_cancelled',
  'Employment Onboarding Cancelled',
  ['employment.onboarding.cancelled'],
  { event_type: 'employment.onboarding.cancelled', employment_id: 'emp_123' },
)

export const remote = createPiece({
  displayName: 'Remote',
  description: 'Manage Remote employments, onboarding, time off, countries, and webhook callbacks.',
  logoUrl: 'https://weavz.io/integrations/remote.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: [remoteOAuth, remoteApiTokenAuth],
  actions: [
    validateConnectionAction,
    listCountriesAction,
    listEmploymentsAction,
    getEmploymentAction,
    updateEmploymentAction,
    inviteEmploymentAction,
    cancelOnboardingAction,
    listTimeOffAction,
    getTimeOffAction,
    createTimeOffAction,
    approveTimeOffAction,
    declineTimeOffAction,
    cancelTimeOffAction,
    listWebhookCallbacksAction,
    createWebhookCallbackAction,
    deleteWebhookCallbackAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    timeOffRequestedTrigger,
    employmentOnboardingCancelledTrigger,
  ],
})
