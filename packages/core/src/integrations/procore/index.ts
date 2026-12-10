import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.procore.com/rest/v1.0'

async function procoreRequest(accessToken: string, path: string, companyId: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Procore-Company-Id': companyId,
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Procore API error (${response.status}): ${text}`)
  return data
}

function parseBody(value: unknown): Record<string, unknown> {
  if (value == null || value === '') return {}
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>
  return value as Record<string, unknown>
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects for a company',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', description: 'The Procore company ID', required: true }),
  },
  async run(context) {
    const { companyId } = context.propsValue as unknown as { companyId: string }
    return procoreRequest((context.auth as any).access_token, `/projects?company_id=${companyId}`, companyId)
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get details of a specific project',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { companyId, projectId } = context.propsValue as unknown as { companyId: string; projectId: string }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}?company_id=${companyId}`, companyId)
  },
})

const listRfisAction = createAction({
  name: 'list_rfis',
  displayName: 'List RFIs',
  description: 'List all RFIs for a project',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { companyId, projectId } = context.propsValue as unknown as { companyId: string; projectId: string }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}/rfis`, companyId)
  },
})

const listSubmittalsAction = createAction({
  name: 'list_submittals',
  displayName: 'List Submittals',
  description: 'List all submittals for a project',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { companyId, projectId } = context.propsValue as unknown as { companyId: string; projectId: string }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}/submittals`, companyId)
  },
})

const createRfiAction = createAction({
  name: 'create_rfi',
  displayName: 'Create RFI',
  description: 'Create an RFI in a Procore project. Body must follow Procore RFI fields for the project.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    question: Property.LongText({ displayName: 'Question', required: false }),
    body: Property.Json({ displayName: 'Additional RFI Fields', required: false }),
  },
  async run(context) {
    const { companyId, projectId, subject, question, body } = context.propsValue as unknown as {
      companyId: string
      projectId: string
      subject: string
      question?: string
      body?: unknown
    }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}/rfis?company_id=${companyId}`, companyId, 'POST', {
      rfi: {
        subject,
        ...(question ? { question } : {}),
        ...parseBody(body),
      },
    })
  },
})

const updateRfiAction = createAction({
  name: 'update_rfi',
  displayName: 'Update RFI',
  description: 'Update fields on a Procore RFI.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    rfiId: Property.ShortText({ displayName: 'RFI ID', required: true }),
    fields: Property.Json({ displayName: 'RFI Fields', description: 'Fields nested under the Procore rfi object.', required: true }),
  },
  async run(context) {
    const { companyId, projectId, rfiId, fields } = context.propsValue as unknown as {
      companyId: string
      projectId: string
      rfiId: string
      fields: unknown
    }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}/rfis/${rfiId}?company_id=${companyId}`, companyId, 'PATCH', {
      rfi: parseBody(fields),
    })
  },
})

const createSubmittalAction = createAction({
  name: 'create_submittal',
  displayName: 'Create Submittal',
  description: 'Create a Procore submittal in a project.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.Json({ displayName: 'Additional Submittal Fields', required: false }),
  },
  async run(context) {
    const { companyId, projectId, title, body } = context.propsValue as unknown as {
      companyId: string
      projectId: string
      title: string
      body?: unknown
    }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}/submittals?company_id=${companyId}`, companyId, 'POST', {
      submittal: { title, ...parseBody(body) },
    })
  },
})

const updateSubmittalAction = createAction({
  name: 'update_submittal',
  displayName: 'Update Submittal',
  description: 'Update fields on a Procore submittal.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    submittalId: Property.ShortText({ displayName: 'Submittal ID', required: true }),
    fields: Property.Json({ displayName: 'Submittal Fields', description: 'Fields nested under the Procore submittal object.', required: true }),
  },
  async run(context) {
    const { companyId, projectId, submittalId, fields } = context.propsValue as unknown as {
      companyId: string
      projectId: string
      submittalId: string
      fields: unknown
    }
    return procoreRequest((context.auth as any).access_token, `/projects/${projectId}/submittals/${submittalId}?company_id=${companyId}`, companyId, 'PATCH', {
      submittal: parseBody(fields),
    })
  },
})

const listWebhookResourcesAction = createAction({
  name: 'list_webhook_resources',
  displayName: 'List Webhook Resources',
  description: 'List Procore webhook resources available for a company or project scope.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
  },
  async run(context) {
    const { companyId, projectId } = context.propsValue as unknown as { companyId: string; projectId?: string }
    const params = new URLSearchParams()
    params.set('company_id', companyId)
    if (projectId) params.set('project_id', projectId)
    return procoreRequest((context.auth as any).access_token, `/webhook_resources?${params}`, companyId)
  },
})

const webhookEventTrigger = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receives a Procore webhook delivery for a hook configured in Procore.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { resource_name: 'RFI', event_type: 'create', resource_id: 123 },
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

export const procore = createPiece({
  displayName: 'Procore',
  description: 'Construction management software for project management, quality, and safety',
  logoUrl: 'https://weavz.io/integrations/procore.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Procore account',
    required: true,
    authUrl: 'https://login.procore.com/oauth/authorize',
    tokenUrl: 'https://login.procore.com/oauth/token',
    scope: [],
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listRfisAction,
    listSubmittalsAction,
    createRfiAction,
    updateRfiAction,
    createSubmittalAction,
    updateSubmittalAction,
    listWebhookResourcesAction,
  ],
  triggers: [webhookEventTrigger],
})
