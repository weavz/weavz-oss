import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type FilevineAuth = {
  apiKey: string
  apiSecret: string
}

const BASE_URL = 'https://api.filevine.io/core'

async function filevineRequest(auth: FilevineAuth, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'x-fv-apikey': auth.apiKey,
      'x-fv-apisecret': auth.apiSecret,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Filevine API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get a project by ID from Filevine',
  requireAuth: true,
  props: {
    projectId: Property.Number({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: number }
    const auth = context.auth as unknown as FilevineAuth
    return filevineRequest(auth, `/projects/${projectId}`)
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a new project in Filevine',
  requireAuth: true,
  props: {
    projectTypeId: Property.Number({ displayName: 'Project Type ID', required: true }),
    projectName: Property.ShortText({ displayName: 'Project Name', required: true }),
    clientName: Property.ShortText({ displayName: 'Client Name', required: false }),
  },
  async run(context) {
    const { projectTypeId, projectName, clientName } = context.propsValue as unknown as {
      projectTypeId: number; projectName: string; clientName?: string
    }
    const auth = context.auth as unknown as FilevineAuth
    const body: Record<string, unknown> = { projectTypeId, projectName }
    if (clientName) body.clientName = clientName
    return filevineRequest(auth, '/projects', 'POST', body)
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a contact by ID from Filevine',
  requireAuth: true,
  props: {
    contactId: Property.Number({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as unknown as { contactId: number }
    const auth = context.auth as unknown as FilevineAuth
    return filevineRequest(auth, `/contacts/${contactId}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in Filevine',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, phone } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; phone?: string
    }
    const auth = context.auth as unknown as FilevineAuth
    const body: Record<string, unknown> = { firstName, lastName }
    if (email) body.email = email
    if (phone) body.phone = phone
    return filevineRequest(auth, '/contacts', 'POST', body)
  },
})

const getDocumentsAction = createAction({
  name: 'get_documents',
  displayName: 'Get Documents',
  description: 'Get documents for a project in Filevine',
  requireAuth: true,
  props: {
    projectId: Property.Number({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: number }
    const auth = context.auth as unknown as FilevineAuth
    return filevineRequest(auth, `/projects/${projectId}/documents`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Filevine API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /projects)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as FilevineAuth
    return filevineRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const projectUpdatedTrigger = createTrigger({
  name: 'project_updated',
  displayName: 'Project Updated',
  description: 'Triggers when a project is updated in Filevine',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { projectId: 123, projectName: 'Smith v. Jones' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as FilevineAuth
    const result = await filevineRequest(auth, '/projects?sortBy=-updatedDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.items || result.records || [])
    return items.filter((r: any) => new Date(r.updatedDate || r.updated_at) > new Date(lastPoll))
  },
})

const documentAddedTrigger = createTrigger({
  name: 'document_added',
  displayName: 'Document Added',
  description: 'Triggers when a new document is added in Filevine',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { documentId: 123, fileName: 'contract.pdf' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as FilevineAuth
    const result = await filevineRequest(auth, '/documents?sortBy=-createdDate')
    await context.store.put('lastPoll', new Date().toISOString())
    const items = Array.isArray(result) ? result : (result.items || result.records || [])
    return items.filter((r: any) => new Date(r.createdDate || r.created_at) > new Date(lastPoll))
  },
})

// --- Piece ---

export const filevine = createPiece({
  displayName: 'Filevine',
  description: 'Legal case management platform',
  logoUrl: 'https://weavz.io/integrations/filevine.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Filevine API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      apiSecret: Property.ShortText({ displayName: 'API Secret', required: true }),
    },
  }),
  actions: [getProjectAction, createProjectAction, getContactAction, createContactAction, getDocumentsAction, customApiCallAction],
  triggers: [projectUpdatedTrigger, documentAddedTrigger],
})
