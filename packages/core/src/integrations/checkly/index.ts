import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type ChecklyAuth = {
  apiKey: string
  accountId: string
}

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.checklyhq.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function toStringArray(value: unknown): string[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean)
  return undefined
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function getAuth(auth: unknown): ChecklyAuth {
  const value = customAuthProps<ChecklyAuth>(auth, 'Checkly authentication')
  if (!value.apiKey) throw new Error('Checkly API key is required.')
  if (!value.accountId) throw new Error('Checkly account ID is required.')
  return value
}

async function checklyRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const auth = getAuth(authInput)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      'X-Checkly-Account': auth.accountId,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let parsed: unknown = {}
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!response.ok) throw new Error(`Checkly API error (${response.status}): ${text || response.statusText}`)
  return text ? parsed : { success: true }
}

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate Checkly API access by listing one check.',
  requireAuth: true,
  props: {},
  async run(context) {
    return checklyRequest(context.auth, '/v1/checks?limit=1')
  },
})

const listChecksAction = createAction({
  name: 'list_checks',
  displayName: 'List Checks',
  description: 'List Checkly checks and monitors for the account.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Optional comma-separated tag filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return checklyRequest(context.auth, `/v1/checks${queryString({
      limit: props.limit ?? 50,
      page: props.page,
      tags: props.tags,
    })}`)
  },
})

const getCheckAction = createAction({
  name: 'get_check',
  displayName: 'Get Check',
  description: 'Retrieve a Checkly check by ID.',
  requireAuth: true,
  props: {
    checkId: Property.ShortText({ displayName: 'Check ID', required: true }),
  },
  async run(context) {
    const { checkId } = context.propsValue as { checkId: string }
    return checklyRequest(context.auth, `/v1/checks/${encodeURIComponent(checkId)}`)
  },
})

function apiCheckBody(props: JsonObject): JsonObject {
  const request = compact({
    method: props.method || 'GET',
    url: props.url,
    body: props.body,
    headers: parseJsonObject(props.headers, 'Headers'),
    queryParameters: parseJsonObject(props.queryParameters, 'Query Parameters'),
  })
  return compact({
    name: props.name,
    activated: props.activated,
    muted: props.muted,
    frequency: props.frequency,
    locations: toStringArray(props.locations),
    tags: toStringArray(props.tags),
    request,
    alertSettings: props.useGlobalAlertSettings === false ? { useGlobalAlertSettings: false } : undefined,
  })
}

const createApiCheckAction = createAction({
  name: 'create_api_check',
  displayName: 'Create API Check',
  description: 'Create a Checkly API check for an HTTP endpoint.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: false,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((value) => ({ label: value, value })) },
    }),
    body: Property.LongText({ displayName: 'Request Body', required: false }),
    headers: Property.Json({ displayName: 'Headers', description: 'JSON object of request headers.', required: false }),
    queryParameters: Property.Json({ displayName: 'Query Parameters', description: 'JSON object of query parameters.', required: false }),
    frequency: Property.Number({ displayName: 'Frequency Minutes', required: false, defaultValue: 10 }),
    locations: Property.ShortText({ displayName: 'Locations', description: 'Comma-separated Checkly location codes.', required: false, defaultValue: 'us-east-1' }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }),
    activated: Property.Checkbox({ displayName: 'Activated', required: false, defaultValue: true }),
    muted: Property.Checkbox({ displayName: 'Muted', required: false, defaultValue: false }),
  },
  async run(context) {
    return checklyRequest(context.auth, '/v1/checks/api', 'POST', apiCheckBody(context.propsValue as JsonObject))
  },
})

const updateApiCheckAction = createAction({
  name: 'update_api_check',
  displayName: 'Update API Check',
  description: 'Update selected fields on a Checkly API check.',
  requireAuth: true,
  props: {
    checkId: Property.ShortText({ displayName: 'Check ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    url: Property.ShortText({ displayName: 'URL', required: false }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: false,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((value) => ({ label: value, value })) },
    }),
    body: Property.LongText({ displayName: 'Request Body', required: false }),
    headers: Property.Json({ displayName: 'Headers', required: false }),
    queryParameters: Property.Json({ displayName: 'Query Parameters', required: false }),
    frequency: Property.Number({ displayName: 'Frequency Minutes', required: false }),
    locations: Property.ShortText({ displayName: 'Locations', description: 'Comma-separated Checkly location codes.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags.', required: false }),
    activated: Property.Checkbox({ displayName: 'Activated', required: false }),
    muted: Property.Checkbox({ displayName: 'Muted', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const checkId = String(props.checkId)
    return checklyRequest(context.auth, `/v1/checks/api/${encodeURIComponent(checkId)}`, 'PUT', apiCheckBody(props))
  },
})

const deleteCheckAction = createAction({
  name: 'delete_check',
  displayName: 'Delete Check',
  description: 'Permanently delete a Checkly check by exact ID.',
  requireAuth: true,
  props: {
    checkId: Property.ShortText({ displayName: 'Check ID', required: true }),
    confirmCheckId: Property.ShortText({ displayName: 'Confirm Check ID', description: 'Must exactly match Check ID.', required: true }),
  },
  async run(context) {
    const { checkId, confirmCheckId } = context.propsValue as { checkId: string; confirmCheckId: string }
    if (confirmCheckId !== checkId) throw new Error('Confirm Check ID must exactly match Check ID.')
    return checklyRequest(context.auth, `/v1/checks/${encodeURIComponent(checkId)}`, 'DELETE')
  },
})

const listCheckResultsAction = createAction({
  name: 'list_check_results',
  displayName: 'List Check Results',
  description: 'List raw Checkly check results for a bounded time window.',
  requireAuth: true,
  props: {
    checkId: Property.ShortText({ displayName: 'Check ID', required: true }),
    from: Property.Number({ displayName: 'From Unix Seconds', required: false }),
    to: Property.Number({ displayName: 'To Unix Seconds', required: false }),
    resultType: Property.StaticDropdown({
      displayName: 'Result Type',
      required: false,
      options: { options: [{ label: 'Final', value: 'FINAL' }, { label: 'Attempt', value: 'ATTEMPT' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return checklyRequest(context.auth, `/v1/check-results/${encodeURIComponent(String(props.checkId))}${queryString({
      from: props.from,
      to: props.to,
      resultType: props.resultType,
    })}`)
  },
})

const triggerCheckGroupAction = createAction({
  name: 'trigger_check_group',
  displayName: 'Trigger Check Group',
  description: 'Create or call a Checkly check group trigger for CI/CD style runs.',
  requireAuth: true,
  props: {
    groupId: Property.Number({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: number }
    return checklyRequest(context.auth, `/v1/triggers/check-groups/${encodeURIComponent(String(groupId))}`, 'POST')
  },
})

const alertWebhookTrigger = createTrigger({
  name: 'alert_webhook',
  displayName: 'Alert Webhook',
  description: 'Receive Checkly alert webhook payloads from a manually configured webhook alert channel.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    CHECK_ID: 'abc123',
    CHECK_NAME: 'API health',
    ALERT_TYPE: 'ALERT_FAILURE',
    CHECK_RESULT_ID: 'result_123',
    RESULT_LINK: 'https://app.checklyhq.com/checks/abc123/results/result_123',
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const checkly = createPiece({
  displayName: 'Checkly',
  description: 'Synthetic monitoring for API, browser, heartbeat, and CI/CD checks.',
  logoUrl: 'https://weavz.io/integrations/checkly.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Checkly API Key',
    description: 'Checkly Public API key and account ID. Sent as Bearer token plus X-Checkly-Account.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    },
  }),
  actions: [
    validateConnectionAction,
    listChecksAction,
    getCheckAction,
    createApiCheckAction,
    updateApiCheckAction,
    deleteCheckAction,
    listCheckResultsAction,
    triggerCheckGroupAction,
  ],
  triggers: [alertWebhookTrigger],
})
