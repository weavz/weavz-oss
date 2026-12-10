import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QuicknodeAuth = {
  apiKey: string
  apiBaseUrl?: string
}

type RequestBody = Record<string, unknown> | unknown[] | string
type QuicknodeContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
  payload?: {
    headers?: Record<string, string>
    body?: unknown
    rawBody?: string
    queryParams?: Record<string, string>
  }
  webhookUrl?: string
}

const BASE_URL = 'https://api.quicknode.com'
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }

const authMarkdown = `
## QuickNode API Setup

Create a QuickNode API key from your QuickNode dashboard.

QuickNode account APIs use the \`x-api-key\` header. Core blockchain RPC calls use the endpoint URL you provide to the action.
`

export const quicknodeAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'QuickNode API key for Admin, Streams, Webhooks, and Key-Value Store APIs.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional override for QuickNode API. Defaults to https://api.quicknode.com.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await quicknodeRequest(getAuth(auth), '/v0/chains', 'GET', undefined, { limit: 1 })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate QuickNode API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): QuicknodeAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: QuicknodeAuth }).props
    : auth as QuicknodeAuth | undefined
  if (!value?.apiKey) throw new Error('QuickNode API key is required.')
  return value
}

function baseUrl(auth: QuicknodeAuth): string {
  return (auth.apiBaseUrl || BASE_URL).replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

async function quicknodeRequest(
  auth: QuicknodeAuth,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
) {
  if (!path.startsWith('/')) throw new Error('QuickNode API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      ...JSON_HEADERS,
      'x-api-key': auth.apiKey,
    },
    ...(hasBody ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`QuickNode API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function quicknodeFormRequest(auth: QuicknodeAuth, path: string, form: FormData) {
  if (!path.startsWith('/')) throw new Error('QuickNode API path must start with /')
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'x-api-key': auth.apiKey,
    },
    body: form,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`QuickNode API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function queryProps(extra: Record<string, any> = {}) {
  return {
    ...extra,
    queryParams: Property.Json({
      displayName: 'Additional Query Parameters',
      description: 'Optional extra query parameters accepted by the QuickNode API.',
      required: false,
    }),
  }
}

function bodyProp(required = true) {
  return Property.Json({
    displayName: 'Body',
    description: 'JSON request body accepted by the official QuickNode API.',
    required,
  })
}

function idProps(label = 'ID') {
  return { id: Property.ShortText({ displayName: label, required: true }) }
}

function apiAction(
  name: string,
  displayName: string,
  description: string,
  method: string,
  pathBuilder: (props: Record<string, unknown>) => string,
  props: Record<string, any>,
  bodyBuilder?: (props: Record<string, unknown>) => RequestBody | undefined,
  queryBuilder?: (props: Record<string, unknown>) => Record<string, unknown> | undefined,
) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as Record<string, unknown>
      return quicknodeRequest(
        getAuth(context.auth),
        pathBuilder(values),
        method,
        bodyBuilder?.(values),
        queryBuilder ? queryBuilder(values) : objectValue(values.queryParams),
      )
    },
  })
}

function simpleGetAction(name: string, displayName: string, description: string, path: string, props = queryProps()) {
  return apiAction(name, displayName, description, 'GET', () => path, props, undefined, (values) => objectValue(values.queryParams))
}

const listChainsAction = simpleGetAction(
  'list_chains',
  'List Chains',
  'List QuickNode-supported chains and networks',
  '/v0/chains',
)

const listEndpointsAction = apiAction(
  'list_endpoints',
  'List Endpoints',
  'List QuickNode endpoints on the account',
  'GET',
  () => '/v0/endpoints',
  queryProps({
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    sort_by: Property.ShortText({ displayName: 'Sort By', required: false }),
    sort_direction: Property.StaticDropdown({
      displayName: 'Sort Direction',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
    }),
  }),
  undefined,
  (props) => ({ ...objectValue(props.queryParams), limit: props.limit, offset: props.offset, search: props.search, sort_by: props.sort_by, sort_direction: props.sort_direction }),
)

const createEndpointAction = apiAction(
  'create_endpoint',
  'Create Endpoint',
  'Create a QuickNode endpoint for a chain and network',
  'POST',
  () => '/v0/endpoints',
  {
    chain: Property.ShortText({ displayName: 'Chain', required: true }),
    network: Property.ShortText({ displayName: 'Network', required: true }),
  },
  (props) => cleanBody({ chain: props.chain, network: props.network }),
)

const getEndpointAction = apiAction('get_endpoint', 'Get Endpoint', 'Get a QuickNode endpoint', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}`, idProps('Endpoint ID'))
const updateEndpointAction = apiAction(
  'update_endpoint',
  'Update Endpoint',
  'Update an endpoint label',
  'PATCH',
  (props) => `/v0/endpoints/${encodeSegment(String(props.id))}`,
  { ...idProps('Endpoint ID'), label: Property.ShortText({ displayName: 'Label', required: true }) },
  (props) => ({ label: props.label }),
)
const deleteEndpointAction = apiAction('delete_endpoint', 'Delete Endpoint', 'Delete a QuickNode endpoint', 'DELETE', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}`, idProps('Endpoint ID'))
const updateEndpointStatusAction = apiAction(
  'update_endpoint_status',
  'Update Endpoint Status',
  'Pause or activate a QuickNode endpoint',
  'PATCH',
  (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/status`,
  {
    ...idProps('Endpoint ID'),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Paused', value: 'paused' }] },
    }),
  },
  (props) => ({ status: props.status }),
)
const getEndpointUrlsAction = apiAction('get_endpoint_urls', 'Get Endpoint URLs', 'Get HTTP and WSS URLs for an endpoint', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/urls`, idProps('Endpoint ID'))
const getEndpointMetricsAction = apiAction('get_endpoint_metrics', 'Get Endpoint Metrics', 'Retrieve endpoint performance metrics', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/metrics`, queryProps(idProps('Endpoint ID')))
const listEndpointLogsAction = apiAction('list_endpoint_logs', 'List Endpoint Logs', 'List recent logs for an endpoint', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/logs`, queryProps(idProps('Endpoint ID')))
const getEndpointLogDetailsAction = apiAction('get_endpoint_log_details', 'Get Endpoint Log Details', 'Get detailed information for an endpoint log entry', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/log_details`, queryProps(idProps('Endpoint ID')))
const getEndpointSecurityAction = apiAction('get_endpoint_security', 'Get Endpoint Security', 'Get endpoint security rules and settings', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/security`, idProps('Endpoint ID'))
const getEndpointSecurityOptionsAction = apiAction('get_endpoint_security_options', 'Get Endpoint Security Options', 'Get endpoint security option flags', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/security_options`, idProps('Endpoint ID'))
const updateEndpointSecurityOptionsAction = apiAction(
  'update_endpoint_security_options',
  'Update Endpoint Security Options',
  'Update endpoint security option flags',
  'PATCH',
  (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/security_options`,
  { ...idProps('Endpoint ID'), body: bodyProp(true) },
  (props) => props.body as RequestBody,
)

const securityRuleOptions = [
  { label: 'Domain Mask', value: 'domain_masks' },
  { label: 'IP Allowlist', value: 'ips' },
  { label: 'JWT', value: 'jwts' },
  { label: 'Referrer', value: 'referrers' },
  { label: 'Request Filter', value: 'request_filters' },
  { label: 'Token', value: 'tokens' },
]

const createSecurityRuleAction = apiAction(
  'create_security_rule',
  'Create Security Rule',
  'Create an endpoint security rule for IPs, JWTs, referrers, domain masks, request filters, or tokens',
  'POST',
  (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/security/${encodeSegment(String(props.ruleType))}`,
  {
    ...idProps('Endpoint ID'),
    ruleType: Property.StaticDropdown({ displayName: 'Rule Type', required: true, options: { options: securityRuleOptions } }),
    body: bodyProp(true),
  },
  (props) => props.body as RequestBody,
)

const deleteSecurityRuleAction = apiAction(
  'delete_security_rule',
  'Delete Security Rule',
  'Delete an endpoint security rule',
  'DELETE',
  (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/security/${encodeSegment(String(props.ruleType))}/${encodeSegment(String(props.ruleId))}`,
  {
    ...idProps('Endpoint ID'),
    ruleType: Property.StaticDropdown({ displayName: 'Rule Type', required: true, options: { options: securityRuleOptions } }),
    ruleId: Property.ShortText({ displayName: 'Rule ID', required: true }),
  },
)

const listMethodRateLimitsAction = apiAction('list_method_rate_limits', 'List Method Rate Limits', 'List RPC method-specific rate limits for an endpoint', 'GET', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/method-rate-limits`, idProps('Endpoint ID'))
const createMethodRateLimitAction = apiAction('create_method_rate_limit', 'Create Method Rate Limit', 'Create an RPC method-specific rate limit', 'POST', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/method-rate-limits`, { ...idProps('Endpoint ID'), body: bodyProp(true) }, (props) => props.body as RequestBody)
const updateMethodRateLimitAction = apiAction('update_method_rate_limit', 'Update Method Rate Limit', 'Update an RPC method-specific rate limit', 'PATCH', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/method-rate-limits/${encodeSegment(String(props.methodRateLimitId))}`, { ...idProps('Endpoint ID'), methodRateLimitId: Property.ShortText({ displayName: 'Method Rate Limit ID', required: true }), body: bodyProp(true) }, (props) => props.body as RequestBody)
const deleteMethodRateLimitAction = apiAction('delete_method_rate_limit', 'Delete Method Rate Limit', 'Delete an RPC method-specific rate limit', 'DELETE', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/method-rate-limits/${encodeSegment(String(props.methodRateLimitId))}`, { ...idProps('Endpoint ID'), methodRateLimitId: Property.ShortText({ displayName: 'Method Rate Limit ID', required: true }) })
const updateEndpointRateLimitsAction = apiAction('update_endpoint_rate_limits', 'Update Endpoint Rate Limits', 'Update endpoint-level rate limits', 'PUT', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/rate-limits`, { ...idProps('Endpoint ID'), body: bodyProp(true) }, (props) => props.body as RequestBody)

function usageAction(name: string, displayName: string, path: string) {
  return apiAction(name, displayName, `${displayName} from QuickNode Admin API`, 'GET', () => path, queryProps({
    start: Property.ShortText({ displayName: 'Start Date/Time', required: false }),
    end: Property.ShortText({ displayName: 'End Date/Time', required: false }),
  }), undefined, (props) => ({ ...objectValue(props.queryParams), start: props.start, end: props.end }))
}

const getRpcUsageAction = usageAction('get_rpc_usage', 'Get RPC Usage', '/v0/usage/rpc')
const getRpcUsageByChainAction = usageAction('get_rpc_usage_by_chain', 'Get RPC Usage By Chain', '/v0/usage/rpc/by-chain')
const getRpcUsageByEndpointAction = usageAction('get_rpc_usage_by_endpoint', 'Get RPC Usage By Endpoint', '/v0/usage/rpc/by-endpoint')
const getRpcUsageByMethodAction = usageAction('get_rpc_usage_by_method', 'Get RPC Usage By Method', '/v0/usage/rpc/by-method')
const getRpcUsageByTagAction = usageAction('get_rpc_usage_by_tag', 'Get RPC Usage By Tag', '/v0/usage/rpc/by-tag')
const listBillingInvoicesAction = simpleGetAction('list_billing_invoices', 'List Billing Invoices', 'List QuickNode billing invoices', '/v0/billing/invoices')
const listBillingPaymentsAction = simpleGetAction('list_billing_payments', 'List Billing Payments', 'List QuickNode billing payments', '/v0/billing/payments')
const listTeamsAction = simpleGetAction('list_teams', 'List Teams', 'List QuickNode teams', '/v0/teams')
const createTeamAction = apiAction('create_team', 'Create Team', 'Create a QuickNode team', 'POST', () => '/v0/teams', { body: bodyProp(true) }, (props) => props.body as RequestBody)
const getTeamAction = apiAction('get_team', 'Get Team', 'Get a QuickNode team', 'GET', (props) => `/v0/teams/${encodeSegment(String(props.id))}`, idProps('Team ID'))
const deleteTeamAction = apiAction('delete_team', 'Delete Team', 'Delete a QuickNode team', 'DELETE', (props) => `/v0/teams/${encodeSegment(String(props.id))}`, idProps('Team ID'))
const listEndpointTagsAction = simpleGetAction('list_endpoint_tags', 'List Endpoint Tags', 'List account endpoint tags', '/v0/endpoints/tags')
const addEndpointTagAction = apiAction('add_endpoint_tag', 'Add Endpoint Tag', 'Add a tag to an endpoint', 'POST', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/tags`, { ...idProps('Endpoint ID'), body: bodyProp(true) }, (props) => props.body as RequestBody)
const removeEndpointTagAction = apiAction('remove_endpoint_tag', 'Remove Endpoint Tag', 'Remove a tag from an endpoint', 'DELETE', (props) => `/v0/endpoints/${encodeSegment(String(props.id))}/tags/${encodeSegment(String(props.tagId))}`, { ...idProps('Endpoint ID'), tagId: Property.ShortText({ displayName: 'Tag ID', required: true }) })

const listStreamsAction = apiAction('list_streams', 'List Streams', 'List QuickNode Streams', 'GET', () => '/streams/rest/v1/streams', queryProps({
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), limit: props.limit, offset: props.offset }))
const createStreamAction = apiAction('create_stream', 'Create Stream', 'Create a QuickNode Stream from the official Streams API payload', 'POST', () => '/streams/rest/v1/streams', { body: bodyProp(true) }, (props) => props.body as RequestBody)
const getStreamAction = apiAction('get_stream', 'Get Stream', 'Get a QuickNode Stream', 'GET', (props) => `/streams/rest/v1/streams/${encodeSegment(String(props.id))}`, idProps('Stream ID'))
const updateStreamAction = apiAction('update_stream', 'Update Stream', 'Update a QuickNode Stream', 'PATCH', (props) => `/streams/rest/v1/streams/${encodeSegment(String(props.id))}`, { ...idProps('Stream ID'), body: bodyProp(true) }, (props) => props.body as RequestBody)
const deleteStreamAction = apiAction('delete_stream', 'Delete Stream', 'Delete a QuickNode Stream', 'DELETE', (props) => `/streams/rest/v1/streams/${encodeSegment(String(props.id))}`, idProps('Stream ID'))
const pauseStreamAction = apiAction('pause_stream', 'Pause Stream', 'Pause a QuickNode Stream', 'POST', (props) => `/streams/rest/v1/streams/${encodeSegment(String(props.id))}/pause`, idProps('Stream ID'))
const activateStreamAction = apiAction('activate_stream', 'Activate Stream', 'Activate a QuickNode Stream', 'POST', (props) => `/streams/rest/v1/streams/${encodeSegment(String(props.id))}/activate`, idProps('Stream ID'))
const testStreamFilterAction = apiAction('test_stream_filter', 'Test Stream Filter', 'Dry-run a Streams JavaScript filter function', 'POST', () => '/streams/rest/v1/streams/test_filter', { body: bodyProp(true) }, (props) => props.body as RequestBody)
const getEnabledStreamsCountAction = simpleGetAction('get_enabled_streams_count', 'Get Enabled Streams Count', 'Get count of enabled QuickNode Streams', '/streams/rest/v1/streams/enabled_count')

const listWebhooksAction = apiAction('list_webhooks', 'List Webhooks', 'List QuickNode Webhooks', 'GET', () => '/webhooks/rest/v1/webhooks', queryProps({
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}), undefined, (props) => ({ ...objectValue(props.queryParams), limit: props.limit, offset: props.offset }))
const createWebhookFromTemplateAction = apiAction('create_webhook_from_template', 'Create Webhook From Template', 'Create a QuickNode Webhook from a template', 'POST', (props) => `/webhooks/rest/v1/webhooks/template/${encodeSegment(String(props.templateId))}`, {
  templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
  body: bodyProp(true),
}, (props) => props.body as RequestBody)
const getWebhookAction = apiAction('get_webhook', 'Get Webhook', 'Get a QuickNode Webhook', 'GET', (props) => `/webhooks/rest/v1/webhooks/${encodeSegment(String(props.id))}`, idProps('Webhook ID'))
const updateWebhookAction = apiAction('update_webhook', 'Update Webhook', 'Update a QuickNode Webhook', 'PATCH', (props) => `/webhooks/rest/v1/webhooks/${encodeSegment(String(props.id))}`, { ...idProps('Webhook ID'), body: bodyProp(true) }, (props) => props.body as RequestBody)
const updateWebhookTemplateAction = apiAction('update_webhook_template', 'Update Webhook Template', 'Update template arguments for a QuickNode Webhook', 'PATCH', (props) => `/webhooks/rest/v1/webhooks/${encodeSegment(String(props.webhookId))}/template/${encodeSegment(String(props.templateId))}`, {
  webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
  body: bodyProp(true),
}, (props) => props.body as RequestBody)
const deleteWebhookAction = apiAction('delete_webhook', 'Delete Webhook', 'Delete a QuickNode Webhook', 'DELETE', (props) => `/webhooks/rest/v1/webhooks/${encodeSegment(String(props.id))}`, idProps('Webhook ID'))
const pauseWebhookAction = apiAction('pause_webhook', 'Pause Webhook', 'Pause a QuickNode Webhook', 'POST', (props) => `/webhooks/rest/v1/webhooks/${encodeSegment(String(props.id))}/pause`, idProps('Webhook ID'))
const activateWebhookAction = apiAction('activate_webhook', 'Activate Webhook', 'Activate a QuickNode Webhook', 'POST', (props) => `/webhooks/rest/v1/webhooks/${encodeSegment(String(props.id))}/activate`, idProps('Webhook ID'))
const getEnabledWebhooksCountAction = simpleGetAction('get_enabled_webhooks_count', 'Get Enabled Webhooks Count', 'Get count of enabled QuickNode Webhooks', '/webhooks/rest/v1/webhooks/enabled_count')

const listValuesAction = simpleGetAction('list_values', 'List KV Values', 'List QuickNode KV values', '/kv/rest/v1/values')
const createValueAction = apiAction('create_value', 'Create KV Value', 'Create or set a QuickNode KV value', 'POST', () => '/kv/rest/v1/values', { key: Property.ShortText({ displayName: 'Key', required: true }), value: Property.LongText({ displayName: 'Value', required: true }) }, (props) => ({ key: props.key, value: props.value }))
const getValueAction = apiAction('get_value', 'Get KV Value', 'Get a QuickNode KV value', 'GET', (props) => `/kv/rest/v1/values/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const deleteValueAction = apiAction('delete_value', 'Delete KV Value', 'Delete a QuickNode KV value', 'DELETE', (props) => `/kv/rest/v1/values/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const bulkValuesAction = apiAction('bulk_values', 'Bulk KV Values', 'Bulk create or update QuickNode KV values', 'POST', () => '/kv/rest/v1/values/bulk', { body: bodyProp(true) }, (props) => props.body as RequestBody)
const getValuesSizeAction = simpleGetAction('get_values_size', 'Get KV Values Size', 'Get QuickNode KV values size', '/kv/rest/v1/values/size')
const listSetsAction = simpleGetAction('list_sets', 'List KV Sets', 'List QuickNode KV sets', '/kv/rest/v1/sets')
const createSetAction = apiAction('create_set', 'Create KV Set', 'Create or set a QuickNode KV set value', 'POST', () => '/kv/rest/v1/sets', { key: Property.ShortText({ displayName: 'Key', required: true }), value: Property.LongText({ displayName: 'Value', required: true }) }, (props) => ({ key: props.key, value: props.value }))
const getSetAction = apiAction('get_set', 'Get KV Set', 'Get a QuickNode KV set value', 'GET', (props) => `/kv/rest/v1/sets/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const deleteSetAction = apiAction('delete_set', 'Delete KV Set', 'Delete a QuickNode KV set value', 'DELETE', (props) => `/kv/rest/v1/sets/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const bulkSetsAction = apiAction('bulk_sets', 'Bulk KV Sets', 'Bulk create or update QuickNode KV set values', 'POST', () => '/kv/rest/v1/sets/bulk', { body: bodyProp(true) }, (props) => props.body as RequestBody)
const getSetsSizeAction = simpleGetAction('get_sets_size', 'Get KV Sets Size', 'Get QuickNode KV sets size', '/kv/rest/v1/sets/size')
const listListsAction = simpleGetAction('list_lists', 'List KV Lists', 'List QuickNode KV lists', '/kv/rest/v1/lists')
const createListAction = apiAction('create_list', 'Create KV List', 'Create a QuickNode KV list', 'POST', () => '/kv/rest/v1/lists', { key: Property.ShortText({ displayName: 'Key', required: true }), items: Property.Array({ displayName: 'Items', required: true }) }, (props) => ({ key: props.key, items: props.items }))
const getListAction = apiAction('get_list', 'Get KV List', 'Get a QuickNode KV list', 'GET', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const updateListAction = apiAction('update_list', 'Update KV List', 'Update a QuickNode KV list', 'PATCH', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }), items: Property.Array({ displayName: 'Items', required: true }) }, (props) => ({ items: props.items }))
const deleteListAction = apiAction('delete_list', 'Delete KV List', 'Delete a QuickNode KV list', 'DELETE', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const addListItemAction = apiAction('add_list_item', 'Add KV List Item', 'Add an item to a QuickNode KV list', 'POST', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}/items`, { key: Property.ShortText({ displayName: 'Key', required: true }), item: Property.ShortText({ displayName: 'Item', required: true }) }, (props) => ({ item: props.item }))
const deleteListItemAction = apiAction('delete_list_item', 'Delete KV List Item', 'Delete an item from a QuickNode KV list', 'DELETE', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}/items/${encodeSegment(String(props.item))}`, { key: Property.ShortText({ displayName: 'Key', required: true }), item: Property.ShortText({ displayName: 'Item', required: true }) })
const listContainsItemAction = apiAction('list_contains_item', 'Check KV List Item', 'Check whether a QuickNode KV list contains an item', 'GET', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}/contains/${encodeSegment(String(props.item))}`, { key: Property.ShortText({ displayName: 'Key', required: true }), item: Property.ShortText({ displayName: 'Item', required: true }) })
const getListSizeAction = apiAction('get_list_size', 'Get KV List Size', 'Get the size of a QuickNode KV list', 'GET', (props) => `/kv/rest/v1/lists/${encodeSegment(String(props.key))}/size`, { key: Property.ShortText({ displayName: 'Key', required: true }) })
const getAllListsSizeAction = simpleGetAction('get_all_lists_size', 'Get All KV Lists Size', 'Get total QuickNode KV lists size', '/kv/rest/v1/lists/size')

async function rpcEndpointRequest(endpointUrl: string, rpcMethod: string, params?: unknown, id?: string) {
  const response = await fetch(endpointUrl, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: id || 'weavz',
      method: rpcMethod,
      params: Array.isArray(params) ? params : params ?? [],
    }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`QuickNode RPC error (${response.status}): ${text}`)
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const endpointUrlProp = {
  endpointUrl: Property.LongText({ displayName: 'Endpoint URL', description: 'Full QuickNode RPC endpoint URL, including token.', required: true }),
}

function rpcHelperAction(
  name: string,
  displayName: string,
  description: string,
  rpcMethod: string,
  props: Record<string, any>,
  paramsBuilder: (props: Record<string, unknown>) => unknown[],
) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: false,
    props: { ...endpointUrlProp, ...props },
    async run(context) {
      const values = context.propsValue as Record<string, unknown>
      return rpcEndpointRequest(String(values.endpointUrl), rpcMethod, paramsBuilder(values))
    },
  })
}

const callRpcEndpointAction = createAction({
  name: 'call_rpc_endpoint',
  displayName: 'Call RPC Endpoint',
  description: 'Call a QuickNode blockchain JSON-RPC endpoint URL, including provider-supported broadcast methods for already-signed transactions. Weavz does not sign transactions or store private keys.',
  requireAuth: false,
  props: {
    ...endpointUrlProp,
    method: Property.ShortText({ displayName: 'RPC Method', required: true }),
    params: Property.Json({ displayName: 'Params', required: false }),
    id: Property.ShortText({ displayName: 'Request ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { endpointUrl: string; method: string; params?: unknown; id?: string }
    return rpcEndpointRequest(props.endpointUrl, props.method, props.params, props.id)
  },
})

const evmGetBlockNumberAction = rpcHelperAction('evm_get_block_number', 'EVM Get Block Number', 'Call eth_blockNumber on a QuickNode EVM endpoint', 'eth_blockNumber', {}, () => [])
const evmGetBalanceAction = rpcHelperAction('evm_get_balance', 'EVM Get Balance', 'Call eth_getBalance for an address', 'eth_getBalance', {
  address: Property.ShortText({ displayName: 'Address', required: true }),
  block: Property.ShortText({ displayName: 'Block', required: false, defaultValue: 'latest' }),
}, (props) => [props.address, props.block || 'latest'])
const evmGetBlockAction = rpcHelperAction('evm_get_block', 'EVM Get Block', 'Call eth_getBlockByNumber or eth_getBlockByHash', 'eth_getBlockByNumber', {
  block: Property.ShortText({ displayName: 'Block Number/Tag', required: true, defaultValue: 'latest' }),
  includeTransactions: Property.Checkbox({ displayName: 'Include Transactions', required: false }),
}, (props) => [props.block, Boolean(props.includeTransactions)])
const evmGetTransactionAction = rpcHelperAction('evm_get_transaction', 'EVM Get Transaction', 'Call eth_getTransactionByHash', 'eth_getTransactionByHash', {
  transactionHash: Property.ShortText({ displayName: 'Transaction Hash', required: true }),
}, (props) => [props.transactionHash])
const evmGetTransactionReceiptAction = rpcHelperAction('evm_get_transaction_receipt', 'EVM Get Transaction Receipt', 'Call eth_getTransactionReceipt', 'eth_getTransactionReceipt', {
  transactionHash: Property.ShortText({ displayName: 'Transaction Hash', required: true }),
}, (props) => [props.transactionHash])
const evmGetLogsAction = rpcHelperAction('evm_get_logs', 'EVM Get Logs', 'Call eth_getLogs with a filter object', 'eth_getLogs', {
  filter: Property.Json({ displayName: 'Filter', required: true }),
}, (props) => [props.filter])
const evmCallContractAction = rpcHelperAction('evm_call_contract', 'EVM Call Contract', 'Call eth_call with a transaction object', 'eth_call', {
  transaction: Property.Json({ displayName: 'Transaction', required: true }),
  block: Property.ShortText({ displayName: 'Block', required: false, defaultValue: 'latest' }),
}, (props) => [props.transaction, props.block || 'latest'])
const evmEstimateGasAction = rpcHelperAction('evm_estimate_gas', 'EVM Estimate Gas', 'Call eth_estimateGas with a transaction object', 'eth_estimateGas', {
  transaction: Property.Json({ displayName: 'Transaction', required: true }),
}, (props) => [props.transaction])
const evmGetGasPriceAction = rpcHelperAction('evm_get_gas_price', 'EVM Get Gas Price', 'Call eth_gasPrice', 'eth_gasPrice', {}, () => [])
const evmSendRawTransactionAction = rpcHelperAction('evm_send_raw_transaction', 'EVM Send Raw Transaction', 'Broadcast a pre-signed EVM transaction through a QuickNode endpoint. Weavz does not sign transactions or store private keys.', 'eth_sendRawTransaction', {
  signedTransaction: Property.LongText({ displayName: 'Signed Transaction Hex', required: true }),
}, (props) => [props.signedTransaction])

const solanaGetSlotAction = rpcHelperAction('solana_get_slot', 'Solana Get Slot', 'Call getSlot on a QuickNode Solana endpoint', 'getSlot', {
  config: Property.Json({ displayName: 'Config', required: false }),
}, (props) => hasValue(props.config) ? [props.config] : [])
const solanaGetBalanceAction = rpcHelperAction('solana_get_balance', 'Solana Get Balance', 'Call getBalance for a Solana public key', 'getBalance', {
  publicKey: Property.ShortText({ displayName: 'Public Key', required: true }),
  config: Property.Json({ displayName: 'Config', required: false }),
}, (props) => hasValue(props.config) ? [props.publicKey, props.config] : [props.publicKey])
const solanaGetAccountInfoAction = rpcHelperAction('solana_get_account_info', 'Solana Get Account Info', 'Call getAccountInfo for a Solana public key', 'getAccountInfo', {
  publicKey: Property.ShortText({ displayName: 'Public Key', required: true }),
  config: Property.Json({ displayName: 'Config', required: false }),
}, (props) => hasValue(props.config) ? [props.publicKey, props.config] : [props.publicKey])
const solanaGetTransactionAction = rpcHelperAction('solana_get_transaction', 'Solana Get Transaction', 'Call getTransaction for a Solana signature', 'getTransaction', {
  signature: Property.ShortText({ displayName: 'Signature', required: true }),
  config: Property.Json({ displayName: 'Config', required: false }),
}, (props) => hasValue(props.config) ? [props.signature, props.config] : [props.signature])
const solanaGetBlockAction = rpcHelperAction('solana_get_block', 'Solana Get Block', 'Call getBlock for a Solana slot', 'getBlock', {
  slot: Property.Number({ displayName: 'Slot', required: true }),
  config: Property.Json({ displayName: 'Config', required: false }),
}, (props) => hasValue(props.config) ? [props.slot, props.config] : [props.slot])
const solanaSendTransactionAction = rpcHelperAction('solana_send_transaction', 'Solana Send Transaction', 'Broadcast a fully signed Solana transaction through a QuickNode endpoint. Weavz does not sign transactions or store private keys.', 'sendTransaction', {
  transaction: Property.LongText({ displayName: 'Signed Transaction', required: true }),
  config: Property.Json({ displayName: 'Config', description: 'Optional Solana sendTransaction config such as encoding, skipPreflight, preflightCommitment, maxRetries, or minContextSlot.', required: false }),
}, (props) => hasValue(props.config) ? [props.transaction, props.config] : [props.transaction])

const getSqlSchemaAction = apiAction('get_sql_schema', 'Get SQL Explorer Schema', 'Get SQL Explorer schema for a cluster', 'GET', (props) => `/sql/rest/v1/schema/${encodeSegment(String(props.clusterId))}`, {
  clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true, defaultValue: 'hyperliquid-core-mainnet' }),
})
const executeSqlQueryAction = apiAction('execute_sql_query', 'Execute SQL Query', 'Execute a SQL Explorer query', 'POST', () => '/sql/rest/v1/query', {
  clusterId: Property.ShortText({ displayName: 'Cluster ID', required: true, defaultValue: 'hyperliquid-core-mainnet' }),
  query: Property.LongText({ displayName: 'SQL Query', required: true }),
}, (props) => ({ clusterId: props.clusterId, query: props.query }))

const getIpfsAccountUsageAction = simpleGetAction('get_ipfs_account_usage', 'Get IPFS Account Usage', 'Get QuickNode IPFS account usage', '/v1/account/usage')
const getIpfsDailyUsageAction = simpleGetAction('get_ipfs_daily_usage', 'Get IPFS Daily Usage', 'Get QuickNode IPFS daily usage', '/v1/account/daily-usage')
const listIpfsGatewaysAction = simpleGetAction('list_ipfs_gateways', 'List IPFS Gateways', 'List QuickNode IPFS gateways', '/v1/gateway')
const createIpfsGatewayAction = apiAction('create_ipfs_gateway', 'Create IPFS Gateway', 'Create a QuickNode IPFS gateway', 'POST', () => '/v1/gateway', {
  name: Property.ShortText({ displayName: 'Gateway Name', required: true }),
  isPrivate: Property.Checkbox({ displayName: 'Private', required: false }),
  isEnabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: true }),
}, (props) => cleanBody({ name: props.name, isPrivate: props.isPrivate, isEnabled: props.isEnabled }))
const getIpfsGatewayAction = apiAction('get_ipfs_gateway', 'Get IPFS Gateway', 'Get a QuickNode IPFS gateway', 'GET', (props) => `/v1/gateway/${encodeSegment(String(props.gatewayName))}`, {
  gatewayName: Property.ShortText({ displayName: 'Gateway Name', required: true }),
})
const updateIpfsGatewayAction = apiAction('update_ipfs_gateway', 'Update IPFS Gateway', 'Update a QuickNode IPFS gateway', 'PATCH', (props) => `/v1/gateway/${encodeSegment(String(props.gatewayName))}`, {
  gatewayName: Property.ShortText({ displayName: 'Gateway Name', required: true }),
  body: bodyProp(true),
}, (props) => props.body as RequestBody)
const deleteIpfsGatewayAction = apiAction('delete_ipfs_gateway', 'Delete IPFS Gateway', 'Delete a QuickNode IPFS gateway', 'DELETE', (props) => `/v1/gateway/${encodeSegment(String(props.gatewayName))}`, {
  gatewayName: Property.ShortText({ displayName: 'Gateway Name', required: true }),
})
const listIpfsPinsAction = simpleGetAction('list_ipfs_pins', 'List IPFS Pins', 'List QuickNode IPFS pins', '/v1/pinning')
const pinIpfsCidAction = apiAction('pin_ipfs_cid', 'Pin IPFS CID', 'Pin an IPFS CID with QuickNode', 'POST', () => '/v1/pinning', {
  cid: Property.ShortText({ displayName: 'CID', required: true }),
  name: Property.ShortText({ displayName: 'Name', required: true }),
  origins: Property.Array({ displayName: 'Origins', required: false }),
  meta: Property.Json({ displayName: 'Metadata', required: false }),
}, (props) => cleanBody({ cid: props.cid, name: props.name, origins: props.origins, meta: props.meta }))
const getIpfsPinAction = apiAction('get_ipfs_pin', 'Get IPFS Pin', 'Get an IPFS pin request', 'GET', (props) => `/v1/pinning/${encodeSegment(String(props.requestId))}`, {
  requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
})
const updateIpfsPinAction = apiAction('update_ipfs_pin', 'Update IPFS Pin', 'Update IPFS pin metadata', 'PATCH', (props) => `/v1/pinning/${encodeSegment(String(props.requestId))}`, {
  requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  body: bodyProp(true),
}, (props) => props.body as RequestBody)
const deleteIpfsPinAction = apiAction('delete_ipfs_pin', 'Delete IPFS Pin', 'Delete an IPFS pin request', 'DELETE', (props) => `/v1/pinning/${encodeSegment(String(props.requestId))}`, {
  requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
})
const getIpfsObjectAction = apiAction('get_ipfs_object', 'Get IPFS Object', 'Get an uploaded IPFS object by request ID', 'GET', (props) => `/v1/s3/get-object/${encodeSegment(String(props.requestId))}`, {
  requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
})
const uploadIpfsObjectAction = createAction({
  name: 'upload_ipfs_object',
  displayName: 'Upload IPFS Object',
  description: 'Upload text content to QuickNode IPFS object storage',
  requireAuth: true,
  props: {
    key: Property.ShortText({ displayName: 'Key', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: true, defaultValue: 'text/plain' }),
    content: Property.LongText({ displayName: 'Content', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { key: string; contentType: string; content: string }
    const form = new FormData()
    form.append('Key', props.key)
    form.append('ContentType', props.contentType)
    form.append('Body', new Blob([props.content], { type: props.contentType }), props.key)
    return quicknodeFormRequest(getAuth(context.auth), '/v1/s3/put-object', form)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any QuickNode REST API endpoint with the connected API key',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: Record<string, unknown>; body?: RequestBody }
    return quicknodeRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, objectValue(props.queryParams))
  },
})

function recordsFrom(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  for (const key of ['data', 'items', 'results', 'streams', 'webhooks', 'endpoints']) {
    const candidate = object?.[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return []
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(record.id ?? record.uuid ?? record.key ?? record.name ?? record.label ?? fallback)
}

function recordVersion(record: Record<string, unknown>): string {
  const timestamp = record.updated_at ?? record.updatedAt ?? record.modified_at ?? record.created_at ?? record.createdAt
  const status = record.status ?? record.state
  const label = record.label ?? record.name
  return [timestamp, status, label].filter(hasValue).map(String).join(':') || JSON.stringify(record)
}

async function pollResource(context: QuicknodeContext, storeKey: string, path: string, queryParams?: Record<string, unknown>) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const data = await quicknodeRequest(getAuth(context.auth), path, 'GET', undefined, queryParams)
  const records = recordsFrom(data)
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: Record<string, unknown>[] = []
  for (const [index, record] of records.entries()) {
    const id = recordId(record, String(index))
    const version = recordVersion(record)
    const prior = previous[id]
    nextState[id] = version
    if (!hasValue(prior) || prior !== version) {
      changed.push({
        ...record,
        _change_type: hasValue(prior) ? 'updated' : 'created',
        _dedupe_key: `quicknode:${storeKey}:${id}:${version || 'unknown'}`,
      })
    }
  }
  await context.store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return ''
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match?.[1] ?? ''
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return bytesToHex(new Uint8Array(signature))
}

function rawPayloadString(payload: QuicknodeContext['payload']): string {
  if (typeof payload?.rawBody === 'string') return payload.rawBody
  if (typeof payload?.body === 'string') return payload.body
  return ''
}

async function verifyQuicknodeSignature(payload: QuicknodeContext['payload'], securityToken?: string): Promise<boolean> {
  if (!securityToken) return true
  const headers = payload?.headers
  const nonce = headerValue(headers, 'x-qn-nonce')
  const timestamp = headerValue(headers, 'x-qn-timestamp')
  const givenSignature = headerValue(headers, 'x-qn-signature').replace(/^sha256=/i, '').toLowerCase()
  if (!nonce || !timestamp || !givenSignature) return false
  const rawBody = rawPayloadString(payload)
  if (!rawBody) throw new Error('QuickNode signature verification requires rawBody or a string body.')
  const expected = await hmacSha256Hex(securityToken, `${nonce}${timestamp}${rawBody}`)
  return timingSafeEqual(expected.toLowerCase(), givenSignature)
}

function webhookBody(payload: QuicknodeContext['payload']): Record<string, unknown> {
  return objectValue(payload?.body) ?? {}
}

function webhookDedupeKey(prefix: string, payload: QuicknodeContext['payload']): string {
  const body = webhookBody(payload)
  const headers = payload?.headers
  const id = body.id ?? body.event_id ?? body.eventId ?? body.hash ?? body.transactionHash ?? body.blockHash ?? body.block_number ?? body.blockNumber
  const timestamp = body.timestamp ?? body.time ?? body.createdAt ?? headerValue(headers, 'x-qn-timestamp')
  const signature = headerValue(headers, 'x-qn-signature')
  return `${prefix}:${id ?? signature ?? 'event'}:${timestamp ?? ''}`
}

async function verifiedWebhookEvent(context: QuicknodeContext, prefix: string, securityToken?: string) {
  const valid = await verifyQuicknodeSignature(context.payload, securityToken)
  if (!valid) throw new Error('Invalid QuickNode webhook signature.')
  return [{ ...webhookBody(context.payload), _dedupe_key: webhookDedupeKey(prefix, context.payload) }]
}

const endpointChangedTrigger = createTrigger({
  name: 'endpoint_changed',
  displayName: 'Endpoint Changed',
  description: 'Poll QuickNode endpoints and emit new or changed endpoints after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 'endpoint_123', label: 'Production Ethereum', status: 'active', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('endpointState', {})
  },
  async onDisable(context) {
    await context.store.delete('endpointState')
  },
  async run(context) {
    const props = (context as unknown as QuicknodeContext).propsValue
    return pollResource(context as unknown as QuicknodeContext, 'endpointState', '/v0/endpoints', { ...objectValue(props.queryParams), limit: props.limit })
  },
})

const streamStatusChangedTrigger = createTrigger({
  name: 'stream_status_changed',
  displayName: 'Stream Status Changed',
  description: 'Poll QuickNode Streams and emit new or changed streams after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 'stream_123', name: 'Blocks stream', status: 'active', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('streamState', {})
  },
  async onDisable(context) {
    await context.store.delete('streamState')
  },
  async run(context) {
    const props = (context as unknown as QuicknodeContext).propsValue
    return pollResource(context as unknown as QuicknodeContext, 'streamState', '/streams/rest/v1/streams', { ...objectValue(props.queryParams), limit: props.limit })
  },
})

const webhookStatusChangedTrigger = createTrigger({
  name: 'webhook_status_changed',
  displayName: 'Webhook Status Changed',
  description: 'Poll QuickNode Webhooks and emit new or changed webhooks after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 'webhook_123', name: 'Wallet activity', status: 'active', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('webhookState', {})
  },
  async onDisable(context) {
    await context.store.delete('webhookState')
  },
  async run(context) {
    const props = (context as unknown as QuicknodeContext).propsValue
    return pollResource(context as unknown as QuicknodeContext, 'webhookState', '/webhooks/rest/v1/webhooks', { ...objectValue(props.queryParams), limit: props.limit })
  },
})

const quicknodeWebhookEventReceivedTrigger = createTrigger({
  name: 'quicknode_webhook_event_received',
  displayName: 'QuickNode Webhook Event Received',
  description: 'Create a QuickNode Webhook from a template and receive matching onchain events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    templateId: Property.ShortText({ displayName: 'Template ID', required: true }),
    name: Property.ShortText({ displayName: 'Webhook Name', required: true }),
    network: Property.ShortText({ displayName: 'Network', required: true }),
    templateArgs: Property.Json({ displayName: 'Template Arguments', required: true }),
    securityToken: Property.ShortText({
      displayName: 'Security Token',
      description: 'Optional token used by QuickNode to sign delivery payloads. Required if you want HMAC verification.',
      required: false,
    }),
    notificationEmail: Property.ShortText({ displayName: 'Notification Email', required: false }),
  },
  sampleData: { data: [{ blockNumber: '17811625' }], _dedupe_key: 'quicknode-webhook:event:17811625' },
  async onEnable(context) {
    const values = context.propsValue as unknown as {
      templateId: string
      name: string
      network: string
      templateArgs: Record<string, unknown>
      securityToken?: string
      notificationEmail?: string
    }
    const result = objectValue(await quicknodeRequest(getAuth(context.auth), `/webhooks/rest/v1/webhooks/template/${encodeSegment(values.templateId)}`, 'POST', cleanBody({
      name: values.name,
      network: values.network,
      notification_email: values.notificationEmail,
      destination_attributes: cleanBody({
        url: context.webhookUrl,
        security_token: values.securityToken,
      }),
      templateArgs: values.templateArgs,
    }))) ?? {}
    const data = objectValue(result.data)
    const id = result.id ?? data?.id ?? result.webhook_id
    if (id) await context.store.put('quicknodeWebhookId', id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('quicknodeWebhookId')
    if (webhookId) {
      await quicknodeRequest(getAuth(context.auth), `/webhooks/rest/v1/webhooks/${encodeSegment(String(webhookId))}`, 'DELETE')
      await context.store.delete('quicknodeWebhookId')
    }
  },
  async run(context) {
    const values = (context as unknown as QuicknodeContext).propsValue as { securityToken?: string }
    return verifiedWebhookEvent(context as unknown as QuicknodeContext, 'quicknode-webhook', values.securityToken)
  },
})

const streamEventReceivedTrigger = createTrigger({
  name: 'stream_event_received',
  displayName: 'Stream Event Received',
  description: 'Receive QuickNode Streams webhook destination deliveries',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    securityToken: Property.ShortText({
      displayName: 'Security Token',
      description: 'Optional Streams security token used for HMAC verification.',
      required: false,
    }),
  },
  sampleData: { data: [{ number: '0x10fb78d' }], _dedupe_key: 'quicknode-stream:event:17811625' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const values = (context as unknown as QuicknodeContext).propsValue as { securityToken?: string }
    return verifiedWebhookEvent(context as unknown as QuicknodeContext, 'quicknode-stream', values.securityToken)
  },
})

export const quicknode = createPiece({
  displayName: 'QuickNode',
  description: 'Manage QuickNode endpoints, usage, Streams, Webhooks, KV storage, and blockchain RPC calls',
  logoUrl: 'https://www.quicknode.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: quicknodeAuth,
  actions: [
    listChainsAction,
    listEndpointsAction,
    createEndpointAction,
    getEndpointAction,
    updateEndpointAction,
    deleteEndpointAction,
    updateEndpointStatusAction,
    getEndpointUrlsAction,
    getEndpointMetricsAction,
    listEndpointLogsAction,
    getEndpointLogDetailsAction,
    getEndpointSecurityAction,
    getEndpointSecurityOptionsAction,
    updateEndpointSecurityOptionsAction,
    createSecurityRuleAction,
    deleteSecurityRuleAction,
    listMethodRateLimitsAction,
    createMethodRateLimitAction,
    updateMethodRateLimitAction,
    deleteMethodRateLimitAction,
    updateEndpointRateLimitsAction,
    getRpcUsageAction,
    getRpcUsageByChainAction,
    getRpcUsageByEndpointAction,
    getRpcUsageByMethodAction,
    getRpcUsageByTagAction,
    listBillingInvoicesAction,
    listBillingPaymentsAction,
    listTeamsAction,
    createTeamAction,
    getTeamAction,
    deleteTeamAction,
    listEndpointTagsAction,
    addEndpointTagAction,
    removeEndpointTagAction,
    listStreamsAction,
    createStreamAction,
    getStreamAction,
    updateStreamAction,
    deleteStreamAction,
    pauseStreamAction,
    activateStreamAction,
    testStreamFilterAction,
    getEnabledStreamsCountAction,
    listWebhooksAction,
    createWebhookFromTemplateAction,
    getWebhookAction,
    updateWebhookAction,
    updateWebhookTemplateAction,
    deleteWebhookAction,
    pauseWebhookAction,
    activateWebhookAction,
    getEnabledWebhooksCountAction,
    listValuesAction,
    createValueAction,
    getValueAction,
    deleteValueAction,
    bulkValuesAction,
    getValuesSizeAction,
    listSetsAction,
    createSetAction,
    getSetAction,
    deleteSetAction,
    bulkSetsAction,
    getSetsSizeAction,
    listListsAction,
    createListAction,
    getListAction,
    updateListAction,
    deleteListAction,
    addListItemAction,
    deleteListItemAction,
    listContainsItemAction,
    getListSizeAction,
    getAllListsSizeAction,
    callRpcEndpointAction,
    evmGetBlockNumberAction,
    evmGetBalanceAction,
    evmGetBlockAction,
    evmGetTransactionAction,
    evmGetTransactionReceiptAction,
    evmGetLogsAction,
    evmCallContractAction,
    evmEstimateGasAction,
    evmGetGasPriceAction,
    evmSendRawTransactionAction,
    solanaGetSlotAction,
    solanaGetBalanceAction,
    solanaGetAccountInfoAction,
    solanaGetTransactionAction,
    solanaGetBlockAction,
    solanaSendTransactionAction,
    getSqlSchemaAction,
    executeSqlQueryAction,
    getIpfsAccountUsageAction,
    getIpfsDailyUsageAction,
    listIpfsGatewaysAction,
    createIpfsGatewayAction,
    getIpfsGatewayAction,
    updateIpfsGatewayAction,
    deleteIpfsGatewayAction,
    listIpfsPinsAction,
    pinIpfsCidAction,
    getIpfsPinAction,
    updateIpfsPinAction,
    deleteIpfsPinAction,
    getIpfsObjectAction,
    uploadIpfsObjectAction,
    customApiCallAction,
  ],
  triggers: [
    endpointChangedTrigger,
    streamStatusChangedTrigger,
    webhookStatusChangedTrigger,
    quicknodeWebhookEventReceivedTrigger,
    streamEventReceivedTrigger,
  ],
})
