import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.render.com/v1'
const CONFIRM_TRIGGER_DEPLOY = 'TRIGGER_DEPLOY'
const CONFIRM_CANCEL_DEPLOY = 'CANCEL_DEPLOY'
const CONFIRM_CREATE_JOB = 'CREATE_JOB'
const CONFIRM_CANCEL_JOB = 'CANCEL_JOB'

type JsonObject = Record<string, unknown>

function renderToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object') {
    const value = auth as JsonObject
    if (typeof value.secret_text === 'string') return value.secret_text
    if (typeof value.access_token === 'string') return value.access_token
  }
  throw new Error('Render API key is missing.')
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function compact(body: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => {
    if (value === undefined || value === null || value === '') return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

async function renderRequest(token: string, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Render API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const serviceTypeOptions = [
  { label: 'Web Service', value: 'web_service' },
  { label: 'Static Site', value: 'static_site' },
  { label: 'Private Service', value: 'private_service' },
  { label: 'Background Worker', value: 'background_worker' },
  { label: 'Cron Job', value: 'cron_job' },
]

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Render services with optional filters and cursor pagination.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    type: Property.StaticDropdown({ displayName: 'Service Type', required: false, options: { options: serviceTypeOptions } }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: false }),
    region: Property.ShortText({ displayName: 'Region', required: false }),
    ownerId: Property.ShortText({ displayName: 'Owner ID', required: false }),
    includePreviews: Property.Checkbox({ displayName: 'Include Previews', required: false, defaultValue: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name?: string
      type?: string
      environmentId?: string
      region?: string
      ownerId?: string
      includePreviews?: boolean
      cursor?: string
      limit?: number
    }
    return renderRequest(renderToken(context.auth), '/services', 'GET', undefined, {
      name: props.name,
      type: props.type,
      environmentId: props.environmentId,
      region: props.region,
      ownerId: props.ownerId,
      includePreviews: props.includePreviews === true,
      cursor: props.cursor,
      limit: props.limit ?? 20,
    })
  },
})

const getServiceAction = createAction({
  name: 'get_service',
  displayName: 'Get Service',
  description: 'Retrieve one Render service by ID.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  async run(context) {
    const { serviceId } = context.propsValue as unknown as { serviceId: string }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(serviceId)}`)
  },
})

const listDeploysAction = createAction({
  name: 'list_deploys',
  displayName: 'List Deploys',
  description: 'List deploys for one Render service.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional comma-separated deploy statuses.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; status?: string; cursor?: string; limit?: number }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/deploys`, 'GET', undefined, {
      status: props.status,
      cursor: props.cursor,
      limit: props.limit ?? 20,
    })
  },
})

const getDeployAction = createAction({
  name: 'get_deploy',
  displayName: 'Get Deploy',
  description: 'Retrieve one Render deploy by service and deploy ID.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    deployId: Property.ShortText({ displayName: 'Deploy ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; deployId: string }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/deploys/${encodeSegment(props.deployId)}`)
  },
})

const createDeployAction = createAction({
  name: 'create_deploy',
  displayName: 'Create Deploy',
  description: 'Trigger a Render deploy for a service. Requires exact confirmation.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    clearCache: Property.StaticDropdown({
      displayName: 'Clear Cache',
      required: false,
      options: {
        options: [
          { label: 'Do Not Clear', value: 'do_not_clear' },
          { label: 'Clear', value: 'clear' },
        ],
      },
    }),
    commitId: Property.ShortText({ displayName: 'Commit ID', required: false }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: false }),
    deployMode: Property.StaticDropdown({
      displayName: 'Deploy Mode',
      required: false,
      options: {
        options: [
          { label: 'Build and Deploy', value: 'build_and_deploy' },
          { label: 'Deploy Only', value: 'deploy_only' },
        ],
      },
    }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_TRIGGER_DEPLOY} to trigger a deploy.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; clearCache?: string; commitId?: string; imageUrl?: string; deployMode?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_TRIGGER_DEPLOY) throw new Error(`Type ${CONFIRM_TRIGGER_DEPLOY} to trigger this deploy.`)
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/deploys`, 'POST', compact({
      clearCache: props.clearCache,
      commitId: props.commitId,
      imageUrl: props.imageUrl,
      deployMode: props.deployMode,
    }))
  },
})

const cancelDeployAction = createAction({
  name: 'cancel_deploy',
  displayName: 'Cancel Deploy',
  description: 'Cancel an in-progress Render deploy. Requires exact confirmation.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    deployId: Property.ShortText({ displayName: 'Deploy ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CANCEL_DEPLOY} to cancel the deploy.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; deployId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_CANCEL_DEPLOY) throw new Error(`Type ${CONFIRM_CANCEL_DEPLOY} to cancel this deploy.`)
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/deploys/${encodeSegment(props.deployId)}/cancel`, 'POST')
  },
})

const listEnvironmentVariablesAction = createAction({
  name: 'list_environment_variables',
  displayName: 'List Environment Variables',
  description: 'List service-level Render environment variables.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; cursor?: string; limit?: number }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/env-vars`, 'GET', undefined, {
      cursor: props.cursor,
      limit: props.limit ?? 20,
    })
  },
})

const setEnvironmentVariableAction = createAction({
  name: 'set_environment_variable',
  displayName: 'Set Environment Variable',
  description: 'Add or update a service-level Render environment variable.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    key: Property.ShortText({ displayName: 'Key', required: true }),
    value: Property.LongText({ displayName: 'Value', description: 'Environment value to set. Leave blank only when Generate Value is enabled.', required: false }),
    generateValue: Property.Checkbox({ displayName: 'Generate Value', description: 'Ask Render to generate the value instead of sending one.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; key: string; value?: string; generateValue?: boolean }
    const body = props.generateValue === true ? { generateValue: true } : { value: props.value }
    if (props.generateValue !== true && !props.value) throw new Error('Value is required unless Generate Value is enabled.')
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/env-vars/${encodeSegment(props.key)}`, 'PUT', body)
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List one-off jobs for a Render service.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional comma-separated statuses: pending,running,succeeded,failed,canceled.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; status?: string; cursor?: string; limit?: number }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/jobs`, 'GET', undefined, {
      status: props.status,
      cursor: props.cursor,
      limit: props.limit ?? 20,
    })
  },
})

const createJobAction = createAction({
  name: 'create_job',
  displayName: 'Create Job',
  description: 'Run a one-off job from a Render service. Requires exact confirmation.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    startCommand: Property.LongText({ displayName: 'Start Command', required: true }),
    planId: Property.ShortText({ displayName: 'Plan ID', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CREATE_JOB} to create the job.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; startCommand: string; planId?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_CREATE_JOB) throw new Error(`Type ${CONFIRM_CREATE_JOB} to create this job.`)
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/jobs`, 'POST', compact({
      startCommand: props.startCommand,
      planId: props.planId,
    }))
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Retrieve one Render one-off job.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; jobId: string }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/jobs/${encodeSegment(props.jobId)}`)
  },
})

const cancelJobAction = createAction({
  name: 'cancel_job',
  displayName: 'Cancel Job',
  description: 'Cancel a running Render one-off job. Requires exact confirmation.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CANCEL_JOB} to cancel the job.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; jobId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_CANCEL_JOB) throw new Error(`Type ${CONFIRM_CANCEL_JOB} to cancel this job.`)
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/jobs/${encodeSegment(props.jobId)}/cancel`, 'POST')
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List recent events for one Render service.',
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    eventType: Property.ShortText({ displayName: 'Event Type', required: false }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO 8601 timestamp.', required: false }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO 8601 timestamp.', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; eventType?: string; startTime?: string; endTime?: string; cursor?: string; limit?: number }
    return renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/events`, 'GET', undefined, {
      eventType: props.eventType,
      startTime: props.startTime,
      endTime: props.endTime,
      cursor: props.cursor,
      limit: props.limit ?? 20,
    })
  },
})

const deployFinishedTrigger = createTrigger({
  name: 'deploy_finished',
  displayName: 'Deploy Finished',
  description: 'Triggers when a Render deploy reaches a terminal status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
  },
  sampleData: {
    deploy: {
      id: 'dep-cph1rs3idesc73a2b2mg',
      status: 'live',
      updatedAt: '2026-06-21T00:00:00Z',
    },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { serviceId } = context.propsValue as unknown as { serviceId: string }
    const lastPoll = await context.store.get('lastPoll') as string | null
    const response = await renderRequest(renderToken(context.auth), `/services/${encodeSegment(serviceId)}/deploys`, 'GET', undefined, { limit: 50 }) as JsonObject[]
    const terminal = new Set(['live', 'deactivated', 'build_failed', 'update_failed', 'canceled'])
    const results = response.filter((item) => {
      const deploy = (item.deploy && typeof item.deploy === 'object' ? item.deploy : item) as JsonObject
      const status = String(deploy.status ?? '')
      const updatedAt = String(deploy.updatedAt ?? deploy.updated_at ?? deploy.finishedAt ?? deploy.createdAt ?? '')
      return terminal.has(status) && (!lastPoll || (updatedAt && new Date(updatedAt) > new Date(lastPoll)))
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return results
  },
})

const serviceEventTrigger = createTrigger({
  name: 'service_event',
  displayName: 'Service Event',
  description: 'Triggers when a new Render service event appears.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    serviceId: Property.ShortText({ displayName: 'Service ID', required: true }),
    eventType: Property.ShortText({ displayName: 'Event Type', required: false }),
  },
  sampleData: {
    id: 'event-id',
    type: 'deploy_started',
    createdAt: '2026-06-21T00:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { serviceId: string; eventType?: string }
    const lastPoll = await context.store.get('lastPoll') as string | null
    const events = await renderRequest(renderToken(context.auth), `/services/${encodeSegment(props.serviceId)}/events`, 'GET', undefined, {
      eventType: props.eventType,
      limit: 50,
    }) as JsonObject[]
    const results = events.filter((item) => {
      const event = (item.event && typeof item.event === 'object' ? item.event : item) as JsonObject
      const createdAt = String(event.createdAt ?? event.created_at ?? item.createdAt ?? '')
      return !lastPoll || (createdAt && new Date(createdAt) > new Date(lastPoll))
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return results
  },
})

export const render = createPiece({
  displayName: 'Render',
  description: 'Operate Render services, deploys, environment variables, jobs, and service events.',
  logoUrl: 'https://weavz.io/integrations/render.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Render API key from Account Settings.',
    required: true,
  }),
  actions: [
    listServicesAction,
    getServiceAction,
    listDeploysAction,
    getDeployAction,
    createDeployAction,
    cancelDeployAction,
    listEnvironmentVariablesAction,
    setEnvironmentVariableAction,
    listJobsAction,
    createJobAction,
    getJobAction,
    cancelJobAction,
    listEventsAction,
  ],
  triggers: [deployFinishedTrigger, serviceEventTrigger],
})
