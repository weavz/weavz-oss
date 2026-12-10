import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.stuart.com'

const stuartAuth = PieceAuth.OAuth2({
  displayName: 'Stuart OAuth2',
  description: 'Connect Stuart using an OAuth2 client-credentials app configured in Weavz.',
  required: true,
  authUrl: 'https://api.stuart.com/oauth/token',
  tokenUrl: 'https://api.stuart.com/oauth/token',
  scope: [],
})
;(stuartAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(stuartAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function jsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function compact(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return { body: text }
  }
}

async function stuartRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${oauthAccessToken(auth, 'Stuart OAuth access token')}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Stuart API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List Stuart delivery jobs created in the account.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    clientReference: Property.ShortText({ displayName: 'Client Reference', required: false }),
    active: Property.Checkbox({ displayName: 'Active Only', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return stuartRequest(context.auth, '/v2/jobs', {
      query: compact({
        status: props.status,
        page: props.page,
        per_page: props.perPage,
        client_reference: props.clientReference,
        active: props.active,
      }),
    })
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Retrieve a Stuart delivery job by ID.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { jobId: string }
    return stuartRequest(context.auth, `/v2/jobs/${encodeURIComponent(props.jobId)}`)
  },
})

const priceJobAction = createAction({
  name: 'price_job',
  displayName: 'Price Job',
  description: 'Request a Stuart delivery price using the same payload shape as job creation.',
  requireAuth: true,
  props: {
    job: Property.Json({ displayName: 'Job Body', description: 'Stuart job pricing request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { job: unknown }
    return stuartRequest(context.auth, '/v2/jobs/pricing', { method: 'POST', body: jsonObject(props.job, 'Job Body') })
  },
})

const createJobAction = createAction({
  name: 'create_job',
  displayName: 'Create Job',
  description: 'Create a Stuart last-mile delivery job.',
  requireAuth: true,
  props: {
    job: Property.Json({ displayName: 'Job Body', description: 'Stuart job creation payload with pickup and dropoff tasks.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { job: unknown }
    return stuartRequest(context.auth, '/v2/jobs', { method: 'POST', body: jsonObject(props.job, 'Job Body') })
  },
})

const cancelJobAction = createAction({
  name: 'cancel_job',
  displayName: 'Cancel Job',
  description: 'Cancel a Stuart delivery job with a documented cancellation reason.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    reason: Property.StaticDropdown({
      displayName: 'Reason',
      required: true,
      options: {
        options: [
          { label: 'Duplicate Order', value: 'duplicate_order' },
          { label: 'Courier Issue', value: 'courier_issue' },
          { label: 'Incorrect Package', value: 'incorrect_package' },
          { label: 'Job Expired', value: 'job_expired' },
          { label: 'Cold Chain', value: 'cold_chain' },
          { label: 'Other', value: 'other' },
        ],
      },
    }),
    comment: Property.ShortText({ displayName: 'Comment', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Cancellation', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { jobId: string; reason: string; comment?: string; confirm: boolean }
    if (props.confirm !== true) throw new Error('Confirm cancellation before cancelling the Stuart job.')
    return stuartRequest(context.auth, `/v2/jobs/${encodeURIComponent(props.jobId)}/cancel`, {
      method: 'PATCH',
      body: compact({ reason_key: props.reason, comment: props.comment }),
    })
  },
})

const jobWebhookTrigger = createTrigger({
  name: 'job_webhook',
  displayName: 'Job Webhook',
  description: 'Receive Stuart job/update and delivery/update webhook payloads. Configure this callback URL in the Stuart dashboard or webhook API.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { event: 'job/update', job: { id: 123, status: 'in_progress' } },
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

export const stuart = createPiece({
  displayName: 'Stuart',
  description: 'Same-day and last-mile delivery jobs, pricing, cancellation, tracking lookups, and delivery webhook payloads.',
  logoUrl: 'https://weavz.io/integrations/stuart.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: stuartAuth,
  actions: [listJobsAction, getJobAction, priceJobAction, createJobAction, cancelJobAction],
  triggers: [jobWebhookTrigger],
})
