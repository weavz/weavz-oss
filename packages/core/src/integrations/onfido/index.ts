import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type OnfidoAuth = { apiToken: string; region?: string }

function auth(context: { auth: unknown }): Required<OnfidoAuth> {
  const props = customAuthProps<OnfidoAuth>(context.auth, 'Onfido authentication')
  if (!props.apiToken) throw new Error('Onfido API token is required.')
  return { apiToken: props.apiToken, region: props.region || 'eu' }
}

function baseUrl(region: string): string {
  if (region === 'us') return 'https://api.us.onfido.com/v3.6'
  if (region === 'ca') return 'https://api.ca.onfido.com/v3.6'
  return 'https://api.eu.onfido.com/v3.6'
}

async function onfidoRequest(a: Required<OnfidoAuth>, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${baseUrl(a.region)}${path}`, {
    method,
    headers: {
      Authorization: `Token token=${a.apiToken}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Onfido API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function confirm(value: unknown, label: string): void {
  if (value !== true) throw new Error(`${label} must be checked.`)
}

const createApplicant = createAction({
  name: 'create_applicant',
  displayName: 'Create Applicant',
  description: 'Create an Entrust/Onfido applicant for an identity verification workflow.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    dob: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    extra: Property.Json({ displayName: 'Additional Applicant Fields', description: 'Optional official applicant fields such as address, location, id_numbers, or consents.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { firstName: string; lastName: string; email?: string; dob?: string; extra?: JsonObject }
    return onfidoRequest(auth(context), '/applicants', 'POST', {
      first_name: props.firstName,
      last_name: props.lastName,
      ...(props.email ? { email: props.email } : {}),
      ...(props.dob ? { dob: props.dob } : {}),
      ...(props.extra || {}),
    })
  },
})

const getApplicant = createAction({
  name: 'get_applicant',
  displayName: 'Get Applicant',
  description: 'Retrieve a specific applicant by ID.',
  requireAuth: true,
  props: { applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }) },
  async run(context) {
    return onfidoRequest(auth(context), `/applicants/${encodeURIComponent((context.propsValue as { applicantId: string }).applicantId)}`)
  },
})

const updateApplicant = createAction({
  name: 'update_applicant',
  displayName: 'Update Applicant',
  description: 'Update applicant fields before running or rerunning verification.',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }),
    fields: Property.Json({ displayName: 'Applicant Fields', description: 'Official applicant fields to update.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { applicantId: string; fields: JsonObject }
    return onfidoRequest(auth(context), `/applicants/${encodeURIComponent(props.applicantId)}`, 'PUT', props.fields)
  },
})

const deleteApplicant = createAction({
  name: 'delete_applicant',
  displayName: 'Delete Applicant',
  description: 'Delete an applicant. Use precise applicant IDs only.',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { applicantId: string; confirmDelete?: boolean }
    confirm(props.confirmDelete, 'Confirm Delete')
    return onfidoRequest(auth(context), `/applicants/${encodeURIComponent(props.applicantId)}`, 'DELETE')
  },
})

const restoreApplicant = createAction({
  name: 'restore_applicant',
  displayName: 'Restore Applicant',
  description: 'Restore a previously deleted applicant when supported by the account.',
  requireAuth: true,
  props: { applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }) },
  async run(context) {
    return onfidoRequest(auth(context), `/applicants/${encodeURIComponent((context.propsValue as { applicantId: string }).applicantId)}/restore`, 'POST', {})
  },
})

const createWorkflowRun = createAction({
  name: 'create_workflow_run',
  displayName: 'Create Workflow Run',
  description: 'Start a Workflow Studio run for an applicant and workflow ID.',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }),
    workflowId: Property.ShortText({ displayName: 'Workflow ID', required: true }),
    customData: Property.Json({ displayName: 'Custom Data', required: false }),
    link: Property.Json({ displayName: 'Hosted Link Options', description: 'Optional link object with redirect URLs or expiry settings.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { applicantId: string; workflowId: string; customData?: JsonObject; link?: JsonObject }
    return onfidoRequest(auth(context), '/workflow_runs', 'POST', {
      applicant_id: props.applicantId,
      workflow_id: props.workflowId,
      ...(props.customData ? { custom_data: props.customData } : {}),
      ...(props.link ? { link: props.link } : {}),
    })
  },
})

const getWorkflowRun = createAction({
  name: 'get_workflow_run',
  displayName: 'Get Workflow Run',
  description: 'Retrieve verification workflow run status, results, SDK token, and hosted link data.',
  requireAuth: true,
  props: { workflowRunId: Property.ShortText({ displayName: 'Workflow Run ID', required: true }) },
  async run(context) {
    return onfidoRequest(auth(context), `/workflow_runs/${encodeURIComponent((context.propsValue as { workflowRunId: string }).workflowRunId)}`)
  },
})

const createCheck = createAction({
  name: 'create_check',
  displayName: 'Create Classic Check',
  description: 'Create a classic Checks and Reports API check for accounts not yet migrated to Workflow Studio.',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }),
    reports: Property.Json({ displayName: 'Report Names', description: 'Array such as ["document","watchlist_standard"].', required: true }),
    extra: Property.Json({ displayName: 'Additional Check Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { applicantId: string; reports: unknown; extra?: JsonObject }
    return onfidoRequest(auth(context), '/checks', 'POST', { applicant_id: props.applicantId, report_names: props.reports, ...(props.extra || {}) })
  },
})

const createWebhook = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create an Onfido webhook subscription for verification events.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Json({ displayName: 'Events', description: 'Array of official event names.', required: true }),
    environments: Property.Json({ displayName: 'Environments', description: 'Optional array such as ["live","sandbox"].', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { url: string; events: unknown; environments?: unknown; enabled?: boolean }
    return onfidoRequest(auth(context), '/webhooks', 'POST', {
      url: props.url,
      events: props.events,
      ...(props.environments ? { environments: props.environments } : {}),
      ...(props.enabled !== undefined ? { enabled: props.enabled } : {}),
    })
  },
})

const deleteWebhook = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete an Onfido webhook subscription by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { webhookId: string; confirmDelete?: boolean }
    confirm(props.confirmDelete, 'Confirm Delete')
    return onfidoRequest(auth(context), `/webhooks/${encodeURIComponent(props.webhookId)}`, 'DELETE')
  },
})

const webhookEvent = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Onfido webhook payloads after configuring a webhook subscription.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { payload: { resource_type: 'workflow_run', action: 'workflow_run.completed' } },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const onfido = createPiece({
  displayName: 'Onfido',
  description: 'Entrust/Onfido identity verification workflows, applicants, checks, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/onfido.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Onfido API Token',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', description: 'Entrust/Onfido API token from the Dashboard.', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: true,
        defaultValue: 'eu',
        options: { options: [{ label: 'EU', value: 'eu' }, { label: 'US', value: 'us' }, { label: 'Canada', value: 'ca' }] },
      }),
    },
  }),
  actions: [createApplicant, getApplicant, updateApplicant, deleteApplicant, restoreApplicant, createWorkflowRun, getWorkflowRun, createCheck, createWebhook, deleteWebhook],
  triggers: [webhookEvent],
})
