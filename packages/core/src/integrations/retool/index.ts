import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type RetoolAuth = { baseUrl: string; apiKey: string }

function getRetoolBaseUrl(auth: RetoolAuth): string {
  const base = auth.baseUrl.replace(/\/$/, '')
  return base.includes('retool.com') ? base : `${base}`
}

async function retoolApiRequest(auth: RetoolAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = getRetoolBaseUrl(auth)
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Retool API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function retoolWorkflowRequest(auth: RetoolAuth, workflowId: string, apiKey: string, body?: Record<string, unknown>) {
  const baseUrl = getRetoolBaseUrl(auth)
  const response = await fetch(`${baseUrl}/api/v1/workflows/${workflowId}/startTrigger`, {
    method: 'POST',
    headers: {
      'X-Workflow-Api-Key': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Retool Workflow error (${response.status}): ${error}`)
  }
  return response.json()
}

const triggerWorkflowAction = createAction({
  name: 'trigger_workflow',
  displayName: 'Trigger Workflow',
  description: 'Trigger a Retool workflow via its webhook endpoint',
  requireAuth: true,
  props: {
    workflowId: Property.ShortText({
      displayName: 'Workflow ID',
      description: 'The UUID of the workflow to trigger',
      required: true,
    }),
    workflowApiKey: Property.ShortText({
      displayName: 'Workflow API Key',
      description: 'The API key for the workflow webhook trigger (starts with retool_wk_)',
      required: true,
    }),
    payload: Property.Object({
      displayName: 'Payload',
      description: 'JSON payload to send to the workflow (accessible via startTrigger.data)',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as RetoolAuth
    const { workflowId, workflowApiKey, payload } = context.propsValue as unknown as {
      workflowId: string; workflowApiKey: string; payload?: Record<string, unknown>
    }
    return retoolWorkflowRequest(auth, workflowId, workflowApiKey, payload)
  },
})

const listResourcesAction = createAction({
  name: 'list_resources',
  displayName: 'List Resources',
  description: 'List all data source resources in your Retool organization',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as RetoolAuth
    return retoolApiRequest(auth, '/api/v2/resources')
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List all folders in your Retool organization',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as RetoolAuth
    return retoolApiRequest(auth, '/api/v2/folders')
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List all users in your Retool organization',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as RetoolAuth
    return retoolApiRequest(auth, '/api/v2/users')
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List all permission groups in your Retool organization',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as RetoolAuth
    return retoolApiRequest(auth, '/api/v2/groups')
  },
})

export const retool = createPiece({
  displayName: 'Retool',
  description: 'Low-code platform for building internal tools with workflows and APIs',
  logoUrl: 'https://cdn.activepieces.com/pieces/retool.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Retool API credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'Your Retool instance URL (e.g., "https://myorg.retool.com" or "https://api.retool.com")',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Your Retool API access token',
        required: true,
      }),
    },
  }),
  actions: [triggerWorkflowAction, listResourcesAction, listFoldersAction, listUsersAction, listGroupsAction],
  triggers: [],
})
