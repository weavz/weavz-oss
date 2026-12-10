import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type WorkizAuth = {
  apiToken?: string
}

type HttpMethod = 'GET' | 'POST'

type WorkizResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  timestampKeys: string[]
}

const resources = {
  job: { singular: 'job', plural: 'jobs', path: '/job', displayName: 'Job', timestampKeys: ['JobDateTime', 'UpdatedDateTime', 'updated_at', 'created_at'] },
  lead: { singular: 'lead', plural: 'leads', path: '/lead', displayName: 'Lead', timestampKeys: ['LeadDateTime', 'UpdatedDateTime', 'updated_at', 'created_at'] },
} satisfies Record<string, WorkizResource>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function workizToken(auth: unknown): string {
  const props = customAuthProps<WorkizAuth>(auth, 'Workiz authentication')
  if (!props.apiToken?.trim()) throw new Error('Workiz API token is required.')
  return props.apiToken.trim()
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object.`)
  }
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) search.append(key, String(item))
      }
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function workizRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const token = encodeURIComponent(workizToken(auth))
  const url = `https://api.workiz.com/api/v1/${token}${appendQuery(path, query)}`
  const response = await fetch(url, {
    method,
    headers: {
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Workiz API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['data', 'items', 'records', 'results', 'jobs', 'leads']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

const listProps = {
  start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD. Defaults to the provider API default window when omitted.', required: false }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  records: Property.Number({ displayName: 'Records', description: 'Maximum 100.', required: false, defaultValue: 100 }),
  only_open: Property.Checkbox({ displayName: 'Only Open', required: false }),
  status: Property.Array({ displayName: 'Statuses', description: 'One or more Workiz status names.', required: false }),
}

function listResourceAction(resource: WorkizResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}s`,
    description: `List Workiz ${resource.displayName.toLowerCase()} records.`,
    requireAuth: true,
    props: listProps,
    async run(context) {
      return workizRequest(context.auth, `${resource.path}/all/`, 'GET', undefined, context.propsValue as JsonObject)
    },
  })
}

function getResourceAction(resource: WorkizResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Workiz ${resource.displayName.toLowerCase()} by UUID.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: `${resource.displayName} UUID`, required: true }),
    },
    async run(context) {
      const { uuid } = context.propsValue as { uuid: string }
      return workizRequest(context.auth, `${resource.path}/get/${encodeURIComponent(uuid)}/`)
    },
  })
}

function createResourceAction(resource: WorkizResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Workiz ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return workizRequest(context.auth, `${resource.path}/create/`, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: WorkizResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Workiz ${resource.displayName.toLowerCase()}. Include the UUID field required by Workiz in the body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return workizRequest(context.auth, `${resource.path}/update/`, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function pollingTrigger(resource: WorkizResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Workiz ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: listProps,
    sampleData: { UUID: 'uuid_123', JobDateTime: '2026-06-21 12:00:00' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await workizRequest(context.auth, `${resource.path}/all/`, 'GET', undefined, { ...context.propsValue, records: 100 })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

const assignJobAction = createAction({
  name: 'assign_job',
  displayName: 'Assign Job',
  description: 'Assign a Workiz team member to a job.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return workizRequest(context.auth, '/job/assign/', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const unassignJobAction = createAction({
  name: 'unassign_job',
  displayName: 'Unassign Job',
  description: 'Remove a Workiz team member assignment from a job.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return workizRequest(context.auth, '/job/unassign/', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const addJobPaymentAction = createAction({
  name: 'add_job_payment',
  displayName: 'Add Job Payment',
  description: 'Record a cash, credit, or check payment on a Workiz job.',
  requireAuth: true,
  props: {
    uuid: Property.ShortText({ displayName: 'Job UUID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Payment Type',
      required: true,
      options: { options: [{ label: 'Cash', value: 'cash' }, { label: 'Credit', value: 'credit' }, { label: 'Check', value: 'check' }] },
    }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { uuid: string; type: string; body: unknown }
    return workizRequest(context.auth, `/job/addPayment/${encodeURIComponent(props.uuid)}/`, 'POST', parseJsonObject(props.body, 'Body'), { type: props.type })
  },
})

const assignLeadAction = createAction({
  name: 'assign_lead',
  displayName: 'Assign Lead',
  description: 'Assign a Workiz team member to a lead.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return workizRequest(context.auth, '/lead/assign/', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const unassignLeadAction = createAction({
  name: 'unassign_lead',
  displayName: 'Unassign Lead',
  description: 'Remove a Workiz team member assignment from a lead.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return workizRequest(context.auth, '/lead/unassign/', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const convertLeadAction = createAction({
  name: 'convert_lead',
  displayName: 'Convert Lead',
  description: 'Convert a Workiz lead into a job.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return workizRequest(context.auth, '/lead/convert/', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

function leadStateAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in Workiz by exact lead UUID.`,
    requireAuth: true,
    props: {
      uuid: Property.ShortText({ displayName: 'Lead UUID', required: true }),
      body: Property.Json({ displayName: 'Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { uuid: string; body?: unknown }
      return workizRequest(context.auth, `${path}/${encodeURIComponent(props.uuid)}/`, 'POST', parseJsonObject(props.body, 'Body'))
    },
  })
}

const listTeamAction = createAction({
  name: 'list_team_members',
  displayName: 'List Team Members',
  description: 'List Workiz team members.',
  requireAuth: true,
  props: {},
  async run(context) {
    return workizRequest(context.auth, '/team/all/')
  },
})

const getTeamMemberAction = createAction({
  name: 'get_team_member',
  displayName: 'Get Team Member',
  description: 'Get a Workiz team member by user ID.',
  requireAuth: true,
  props: { userId: Property.ShortText({ displayName: 'User ID', required: true }) },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return workizRequest(context.auth, `/team/get/${encodeURIComponent(userId)}`)
  },
})

const listTimeOffAction = createAction({
  name: 'list_time_off',
  displayName: 'List Time Off',
  description: 'List Workiz time off entries, optionally for one user.',
  requireAuth: true,
  props: { userName: Property.ShortText({ displayName: 'User Name', required: false }) },
  async run(context) {
    const { userName } = context.propsValue as { userName?: string }
    return workizRequest(context.auth, userName ? `/TimeOff/get/${encodeURIComponent(userName)}` : '/TimeOff/get/')
  },
})

const webhookTrigger = createTrigger({
  name: 'automation_webhook',
  displayName: 'Automation Webhook',
  description: 'Receive manually configured Workiz Automation Center webhooks for jobs, leads, invoices, or estimates.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { UUID: 'uuid_123', event: 'job_updated' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const workiz = createPiece({
  displayName: 'Workiz',
  description: 'Field service scheduling, dispatch, job, lead, and payment operations.',
  logoUrl: 'https://weavz.io/integrations/workiz.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Workiz API Token',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    listResourceAction(resources.job),
    getResourceAction(resources.job),
    createResourceAction(resources.job),
    updateResourceAction(resources.job),
    assignJobAction,
    unassignJobAction,
    addJobPaymentAction,
    listResourceAction(resources.lead),
    getResourceAction(resources.lead),
    createResourceAction(resources.lead),
    updateResourceAction(resources.lead),
    assignLeadAction,
    unassignLeadAction,
    convertLeadAction,
    leadStateAction('mark_lead_lost', 'Mark Lead Lost', '/lead/markLost'),
    leadStateAction('activate_lead', 'Activate Lead', '/lead/activate'),
    listTeamAction,
    getTeamMemberAction,
    listTimeOffAction,
  ],
  triggers: [pollingTrigger(resources.job), pollingTrigger(resources.lead), webhookTrigger],
})
