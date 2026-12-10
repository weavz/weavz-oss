import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type SplunkAuth = {
  baseUrl: string
  token: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Splunk management API base URL is required.')
  const trimmed = value.trim().replace(/\/+$/, '')
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error()
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    throw new Error('Splunk management API base URL must be a valid HTTP(S) URL.')
  }
}

function getAuth(auth: unknown): SplunkAuth {
  const value = customAuthPropsWithLegacySecret<SplunkAuth>(
    auth,
    token => ({ token, baseUrl: 'https://localhost:8089' }),
    'Splunk authentication',
  )
  if (!value.token) throw new Error('Splunk bearer token is required.')
  return {
    baseUrl: normalizeBaseUrl(value.baseUrl),
    token: String(value.token),
  }
}

function formBody(values: JsonObject): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  return params
}

async function splunkRequest(auth: SplunkAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.token}`,
    Accept: 'application/json',
  }
  let requestBody: string | undefined
  if (body) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    requestBody = formBody(body).toString()
  }
  const response = await fetch(`${auth.baseUrl}${path}`, {
    method,
    headers,
    ...(requestBody ? { body: requestBody } : {}),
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
  if (!response.ok) {
    throw new Error(`Splunk API error (${response.status}): ${text || response.statusText}`)
  }
  return parsed
}

function namespacePath(owner: unknown, app: unknown, collectionPath: string): string {
  if (hasValue(owner) || hasValue(app)) {
    return `/servicesNS/${encodeURIComponent(String(owner || '-'))}/${encodeURIComponent(String(app || 'search'))}${collectionPath}`
  }
  return `/services${collectionPath}`
}

const splunkAuth = PieceAuth.CustomAuth({
  displayName: 'Splunk API Token',
  description: 'Splunk Enterprise or Splunk Cloud Platform management REST API URL and bearer token.',
  required: true,
  props: {
    baseUrl: Property.ShortText({
      displayName: 'Management API Base URL',
      description: 'Splunk management API URL, usually https://<host>:8089 for Enterprise or your Splunk Cloud management endpoint.',
      required: true,
    }),
    token: PieceAuth.SecretText({
      displayName: 'Bearer Token',
      description: 'Splunk authentication token sent as Authorization: Bearer <token>.',
      required: true,
    }),
  },
})

const validateConnectionAction = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the Splunk token by reading server information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return splunkRequest(getAuth(context.auth), '/services/server/info?output_mode=json')
  },
})

const createSearchJobAction = createAction({
  name: 'create_search_job',
  displayName: 'Create Search Job',
  description: 'Create a bounded Splunk search job. Use earliest/latest time to avoid all-time searches.',
  requireAuth: true,
  props: {
    search: Property.LongText({ displayName: 'Search', description: 'SPL search string. Prefix with search if needed.', required: true }),
    earliestTime: Property.ShortText({ displayName: 'Earliest Time', description: 'For example -15m or an ISO timestamp.', required: true }),
    latestTime: Property.ShortText({ displayName: 'Latest Time', description: 'For example now or an ISO timestamp.', required: false, defaultValue: 'now' }),
    maxCount: Property.Number({ displayName: 'Max Count', description: 'Maximum events/results Splunk should retain for the job.', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return splunkRequest(getAuth(context.auth), '/services/search/jobs', 'POST', {
      search: props.search,
      earliest_time: props.earliestTime,
      latest_time: props.latestTime || 'now',
      max_count: props.maxCount || 1000,
      output_mode: 'json',
    })
  },
})

const getSearchJobAction = createAction({
  name: 'get_search_job',
  displayName: 'Get Search Job',
  description: 'Get search job status and dispatch state by SID.',
  requireAuth: true,
  props: {
    sid: Property.ShortText({ displayName: 'Search ID (SID)', required: true }),
  },
  async run(context) {
    const { sid } = context.propsValue as { sid: string }
    return splunkRequest(getAuth(context.auth), `/services/search/jobs/${encodeURIComponent(sid)}?output_mode=json`)
  },
})

const getSearchResultsAction = createAction({
  name: 'get_search_results',
  displayName: 'Get Search Results',
  description: 'Get transformed search results for a completed or running search job.',
  requireAuth: true,
  props: {
    sid: Property.ShortText({ displayName: 'Search ID (SID)', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams({ output_mode: 'json' })
    addParam(params, 'count', props.count ?? 100)
    addParam(params, 'offset', props.offset ?? 0)
    return splunkRequest(getAuth(context.auth), `/services/search/jobs/${encodeURIComponent(String(props.sid))}/results${queryString(params)}`)
  },
})

const listSavedSearchesAction = createAction({
  name: 'list_saved_searches',
  displayName: 'List Saved Searches',
  description: 'List saved searches, reports, and alerts in a Splunk namespace.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', description: 'Optional namespace owner. Use - for all owners.', required: false }),
    app: Property.ShortText({ displayName: 'App', description: 'Optional namespace app, for example search.', required: false }),
    search: Property.ShortText({ displayName: 'Name Filter', description: 'Optional Splunk search query over saved search metadata.', required: false }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams({ output_mode: 'json' })
    addParam(params, 'search', props.search)
    addParam(params, 'count', props.count ?? 100)
    addParam(params, 'offset', props.offset ?? 0)
    return splunkRequest(getAuth(context.auth), `${namespacePath(props.owner, props.app, '/saved/searches')}${queryString(params)}`)
  },
})

const getSavedSearchAction = createAction({
  name: 'get_saved_search',
  displayName: 'Get Saved Search',
  description: 'Get one saved search, report, or alert by namespace and name.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: false }),
    app: Property.ShortText({ displayName: 'App', required: false }),
    name: Property.ShortText({ displayName: 'Saved Search Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = `${namespacePath(props.owner, props.app, '/saved/searches')}/${encodeURIComponent(String(props.name))}?output_mode=json`
    return splunkRequest(getAuth(context.auth), path)
  },
})

const dispatchSavedSearchAction = createAction({
  name: 'dispatch_saved_search',
  displayName: 'Dispatch Saved Search',
  description: 'Dispatch a saved search by exact namespace/name. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: false }),
    app: Property.ShortText({ displayName: 'App', required: false }),
    name: Property.ShortText({ displayName: 'Saved Search Name', required: true }),
    triggerActions: Property.Checkbox({ displayName: 'Trigger Alert Actions', required: false, defaultValue: false }),
    confirmDispatch: Property.Checkbox({ displayName: 'Confirm Dispatch', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDispatch !== true) throw new Error('Confirm Dispatch must be checked before dispatching a Splunk saved search.')
    const path = `${namespacePath(props.owner, props.app, '/saved/searches')}/${encodeURIComponent(String(props.name))}/dispatch`
    return splunkRequest(getAuth(context.auth), path, 'POST', {
      output_mode: 'json',
      trigger_actions: props.triggerActions === true ? 1 : 0,
    })
  },
})

const updateSavedSearchAction = createAction({
  name: 'update_saved_search',
  displayName: 'Update Saved Search',
  description: 'Update selected fields for an exact saved search. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: false }),
    app: Property.ShortText({ displayName: 'App', required: false }),
    name: Property.ShortText({ displayName: 'Saved Search Name', required: true }),
    search: Property.LongText({ displayName: 'Search', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    cronSchedule: Property.ShortText({ displayName: 'Cron Schedule', required: false }),
    isScheduled: Property.Checkbox({ displayName: 'Scheduled', required: false }),
    disabled: Property.Checkbox({ displayName: 'Disabled', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked before updating a Splunk saved search.')
    const body: JsonObject = { output_mode: 'json' }
    if (hasValue(props.search)) body.search = props.search
    if (hasValue(props.description)) body.description = props.description
    if (hasValue(props.cronSchedule)) body['cron_schedule'] = props.cronSchedule
    if (hasValue(props.isScheduled)) body['is_scheduled'] = props.isScheduled === true ? 1 : 0
    if (hasValue(props.disabled)) body.disabled = props.disabled === true ? 1 : 0
    const path = `${namespacePath(props.owner, props.app, '/saved/searches')}/${encodeURIComponent(String(props.name))}`
    return splunkRequest(getAuth(context.auth), path, 'POST', body)
  },
})

const listFiredAlertsAction = createAction({
  name: 'list_fired_alerts',
  displayName: 'List Fired Alerts',
  description: 'List fired alert records from Splunk alert history.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const params = new URLSearchParams({ output_mode: 'json' })
    addParam(params, 'count', props.count ?? 100)
    addParam(params, 'offset', props.offset ?? 0)
    return splunkRequest(getAuth(context.auth), `/services/alerts/fired_alerts${queryString(params)}`)
  },
})

const alertWebhookTrigger = createTrigger({
  name: 'alert_webhook_received',
  displayName: 'Alert Webhook Received',
  description: 'Receive Splunk alert webhook payloads. Configure a Splunk webhook alert action to this trigger URL.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    sid: 'scheduler__admin__search__RMD5...',
    search_name: 'High error rate',
    app: 'search',
    owner: 'admin',
    results_link: 'https://splunk.example.com/app/search/@go?sid=...',
    result: { host: 'api-1', count: '42' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const splunk = createPiece({
  displayName: 'Splunk',
  description: 'Splunk Enterprise and Cloud Platform searches, saved searches, alerts, jobs, and webhooks',
  logoUrl: 'https://weavz.io/integrations/splunk.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: splunkAuth,
  actions: [
    validateConnectionAction,
    createSearchJobAction,
    getSearchJobAction,
    getSearchResultsAction,
    listSavedSearchesAction,
    getSavedSearchAction,
    dispatchSavedSearchAction,
    updateSavedSearchAction,
    listFiredAlertsAction,
  ],
  triggers: [alertWebhookTrigger],
})
