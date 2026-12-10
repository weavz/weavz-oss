import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const DEFAULT_BASE_URL = 'https://api.actionstep.com/api/rest'

type JsonObject = Record<string, unknown>

const REST_HOOK_EVENTS = [
  'ActionCreated',
  'ActionUpdated',
  'ActionDocumentCreated',
  'ActionDocumentUpdated',
  'ActionDocumentDeleted',
  'ActionParticipantCreated',
  'ActionParticipantUpdated',
  'ActionParticipantDeleted',
  'FileNoteCreated',
  'FileNoteUpdated',
  'FileNoteDeleted',
  'TaskCreated',
  'TaskUpdated',
  'TaskDeleted',
  'TimeEntryCreated',
  'TimeEntryUpdated',
  'TimeEntryDeleted',
]

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function actionstepApiBase(auth: unknown) {
  const record = isRecord(auth) ? auth : {}
  const props = isRecord(record.props) ? record.props : {}
  const data = isRecord(record.data) ? record.data : {}
  const candidate = record.api_endpoint ?? record.apiEndpoint ?? props.api_endpoint ?? props.apiEndpoint ?? data.api_endpoint ?? data.apiEndpoint
  if (typeof candidate === 'string' && candidate.trim()) {
    const endpoint = candidate.trim().replace(/\/+$/, '')
    return endpoint.endsWith('/rest') ? endpoint : `${endpoint}/rest`
  }
  return DEFAULT_BASE_URL
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function actionstepRequest(auth: unknown, path: string, options: { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: JsonObject } = {}) {
  const url = new URL(`${actionstepApiBase(auth)}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bearer ${oauthAccessToken(auth, 'Actionstep OAuth access token')}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Actionstep API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function compactObject(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function jsonBodyAction(name: string, displayName: string, description: string, path: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: 'Actionstep REST API payload.', required: true }),
    },
    async run(context) {
      const { body } = context.propsValue as unknown as { body: JsonObject }
      if (!isRecord(body)) throw new Error('Body must be a JSON object.')
      return actionstepRequest(context.auth, path, { method, body })
    },
  })
}

function updateByIdAction(name: string, displayName: string, description: string, pathPrefix: string, idPropName: string, idDisplayName: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idPropName]: Property.Number({ displayName: idDisplayName, required: true }),
      body: Property.Json({ displayName: 'Body', description: 'Actionstep REST API fields to update.', required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return actionstepRequest(context.auth, `${pathPrefix}/${props[idPropName]}`, { method: 'PUT', body: props.body as JsonObject })
    },
  })
}

function deleteByIdAction(name: string, displayName: string, description: string, pathPrefix: string, idPropName: string, idDisplayName: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idPropName]: Property.Number({ displayName: idDisplayName, required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return actionstepRequest(context.auth, `${pathPrefix}/${props[idPropName]}`, { method: 'DELETE' })
    },
  })
}

const listMattersAction = createAction({
  name: 'list_matters',
  displayName: 'List Matters',
  description: 'List Actionstep actions/matters with paging and optional status.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { status, page, pageSize } = context.propsValue as unknown as { status?: string; page?: number; pageSize?: number }
    return actionstepRequest(context.auth, '/actions', {
      query: compactObject({ page: page ?? 1, pageSize: pageSize ?? 50, status }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const getMatterAction = createAction({
  name: 'get_matter',
  displayName: 'Get Matter',
  description: 'Get an Actionstep action/matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.Number({ displayName: 'Matter ID', required: true }),
  },
  async run(context) {
    const { matterId } = context.propsValue as unknown as { matterId: number }
    return actionstepRequest(context.auth, `/actions/${matterId}`)
  },
})

const createMatterAction = createAction({
  name: 'create_matter',
  displayName: 'Create Matter',
  description: 'Create a new Actionstep action/matter.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    actionTypeId: Property.Number({ displayName: 'Action Type ID', required: true }),
    assignedTo: Property.Number({ displayName: 'Assigned To Participant ID', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Fields', description: 'Additional Actionstep action fields.', required: false }),
  },
  async run(context) {
    const { name, actionTypeId, assignedTo, extraFields } = context.propsValue as unknown as {
      name: string; actionTypeId: number; assignedTo?: number; extraFields?: JsonObject
    }
    const action = compactObject({ ...(extraFields || {}), name, actionTypeId, assignedToParticipantId: assignedTo })
    return actionstepRequest(context.auth, '/actions', { method: 'POST', body: { actions: [action] } })
  },
})

const updateMatterAction = createAction({
  name: 'update_matter',
  displayName: 'Update Matter',
  description: 'Update an Actionstep action/matter by ID.',
  requireAuth: true,
  props: {
    matterId: Property.Number({ displayName: 'Matter ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Actionstep action fields to update.', required: true }),
  },
  async run(context) {
    const { matterId, body } = context.propsValue as unknown as { matterId: number; body: JsonObject }
    return actionstepRequest(context.auth, `/actions/${matterId}`, { method: 'PUT', body })
  },
})

const deleteMatterAction = deleteByIdAction('delete_matter', 'Delete Matter', 'Delete an Actionstep action/matter by ID.', '/actions', 'matterId', 'Matter ID')

const listParticipantsAction = createAction({
  name: 'list_participants',
  displayName: 'List Participants',
  description: 'List Actionstep participants/contacts.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { page, pageSize } = context.propsValue as unknown as { page?: number; pageSize?: number }
    return actionstepRequest(context.auth, '/participants', { query: { page: page ?? 1, pageSize: pageSize ?? 50 } })
  },
})

const getParticipantAction = createAction({
  name: 'get_participant',
  displayName: 'Get Participant',
  description: 'Get an Actionstep participant/contact by ID.',
  requireAuth: true,
  props: {
    participantId: Property.Number({ displayName: 'Participant ID', required: true }),
  },
  async run(context) {
    const { participantId } = context.propsValue as unknown as { participantId: number }
    return actionstepRequest(context.auth, `/participants/${participantId}`)
  },
})

const createParticipantAction = createAction({
  name: 'create_participant',
  displayName: 'Create Participant',
  description: 'Create an Actionstep participant/contact.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Fields', description: 'Additional Actionstep participant fields.', required: false }),
  },
  async run(context) {
    const { firstName, lastName, email, companyName, extraFields } = context.propsValue as unknown as {
      firstName: string; lastName: string; email?: string; companyName?: string; extraFields?: JsonObject
    }
    const participant = compactObject({ ...(extraFields || {}), firstName, lastName, email, companyName })
    return actionstepRequest(context.auth, '/participants', { method: 'POST', body: { participants: [participant] } })
  },
})

const updateParticipantAction = createAction({
  name: 'update_participant',
  displayName: 'Update Participant',
  description: 'Update an Actionstep participant/contact by ID.',
  requireAuth: true,
  props: {
    participantId: Property.Number({ displayName: 'Participant ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Actionstep participant fields to update.', required: true }),
  },
  async run(context) {
    const { participantId, body } = context.propsValue as unknown as { participantId: number; body: JsonObject }
    return actionstepRequest(context.auth, `/participants/${participantId}`, { method: 'PUT', body })
  },
})

const deleteParticipantAction = deleteByIdAction('delete_participant', 'Delete Participant', 'Delete an Actionstep participant/contact by ID.', '/participants', 'participantId', 'Participant ID')

function listScopedAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      actionId: Property.Number({ displayName: 'Action/Matter ID', required: false }),
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      query: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { actionId?: number; page?: number; pageSize?: number; query?: JsonObject }
      return actionstepRequest(context.auth, path, {
        query: compactObject({ ...(props.query || {}), actionId: props.actionId, page: props.page ?? 1, pageSize: props.pageSize ?? 50 }) as Record<string, string | number | boolean | undefined>,
      })
    },
  })
}

const updateTaskAction = updateByIdAction('update_task', 'Update Task', 'Update an Actionstep task by ID.', '/tasks', 'taskId', 'Task ID')
const deleteTaskAction = deleteByIdAction('delete_task', 'Delete Task', 'Delete an Actionstep task by ID.', '/tasks', 'taskId', 'Task ID')
const updateDocumentAction = updateByIdAction('update_document', 'Update Document Metadata', 'Update Actionstep matter document metadata by ID.', '/documents', 'documentId', 'Document ID')
const deleteDocumentAction = deleteByIdAction('delete_document', 'Delete Document', 'Delete an Actionstep matter document by ID.', '/documents', 'documentId', 'Document ID')
const updateTimeEntryAction = updateByIdAction('update_time_entry', 'Update Time Entry', 'Update an Actionstep time entry by ID.', '/timeentries', 'timeEntryId', 'Time Entry ID')
const deleteTimeEntryAction = deleteByIdAction('delete_time_entry', 'Delete Time Entry', 'Delete an Actionstep time entry by ID.', '/timeentries', 'timeEntryId', 'Time Entry ID')
const updateFileNoteAction = updateByIdAction('update_file_note', 'Update File Note', 'Update an Actionstep file note by ID.', '/filenotes', 'fileNoteId', 'File Note ID')
const deleteFileNoteAction = deleteByIdAction('delete_file_note', 'Delete File Note', 'Delete an Actionstep file note by ID.', '/filenotes', 'fileNoteId', 'File Note ID')

const getReportingDownloadUrlAction = createAction({
  name: 'get_reporting_download_url',
  displayName: 'Get Reporting Download URL',
  description: 'Return the Actionstep reporting download URL for data export reports. The returned URL is time-limited by Actionstep.',
  requireAuth: true,
  props: {},
  async run(context) {
    return actionstepRequest(context.auth, '/reporting/reports')
  },
})

const createRestHookAction = createAction({
  name: 'create_rest_hook',
  displayName: 'Create REST Hook',
  description: 'Create an Actionstep REST Hook subscription.',
  requireAuth: true,
  props: {
    eventName: Property.StaticDropdown({
      displayName: 'Event Name',
      required: true,
      options: { options: REST_HOOK_EVENTS.map(event => ({ label: event, value: event })) },
    }),
    targetUrl: Property.ShortText({ displayName: 'Target URL', required: true }),
  },
  async run(context) {
    const { eventName, targetUrl } = context.propsValue as unknown as { eventName: string; targetUrl: string }
    return actionstepRequest(context.auth, '/resthooks', { method: 'POST', body: { resthooks: { eventName, targetUrl } } })
  },
})

const listRestHooksAction = createAction({
  name: 'list_rest_hooks',
  displayName: 'List REST Hooks',
  description: 'List Actionstep REST Hook subscriptions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return actionstepRequest(context.auth, '/resthooks')
  },
})

const deleteRestHookAction = createAction({
  name: 'delete_rest_hook',
  displayName: 'Delete REST Hook',
  description: 'Delete an Actionstep REST Hook subscription by ID.',
  requireAuth: true,
  props: {
    restHookId: Property.ShortText({ displayName: 'REST Hook ID', required: true }),
  },
  async run(context) {
    const { restHookId } = context.propsValue as unknown as { restHookId: string }
    return actionstepRequest(context.auth, `/resthooks/${restHookId}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call an Actionstep REST API endpoint with the connected OAuth token.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'REST API path, for example /actions.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; query?: JsonObject; body?: JsonObject }
    return actionstepRequest(context.auth, props.path, {
      method: props.method,
      query: props.query as Record<string, string | number | boolean | undefined> | undefined,
      body: props.body,
    })
  },
})

function recordsFromResponse(response: unknown, key: string) {
  if (Array.isArray(response)) return response
  if (isRecord(response)) {
    if (Array.isArray(response[key])) return response[key]
    if (Array.isArray(response.records)) return response.records
    if (Array.isArray(response.data)) return response.data
  }
  return []
}

const matterUpdatedTrigger = createTrigger({
  name: 'matter_updated',
  displayName: 'Matter Updated',
  description: 'Triggers when an Actionstep matter has a newer last modified timestamp.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, name: 'Smith Matter', lastModifiedTimestamp: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('matter_updated:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('matter_updated:lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('matter_updated:lastPoll') as string) || new Date(0).toISOString()
    const result = await actionstepRequest(context.auth, '/actions', { query: { orderBy: '-lastModifiedTimestamp', pageSize: 100 } })
    await context.store.put('matter_updated:lastPoll', new Date().toISOString())
    return (recordsFromResponse(result, 'actions') as JsonObject[]).filter(record => {
      const candidate = record.lastModifiedTimestamp ?? record.modified_at
      return typeof candidate !== 'undefined' && new Date(candidate as string) > new Date(lastPoll)
    })
  },
})

const documentAddedTrigger = createTrigger({
  name: 'document_added',
  displayName: 'Document Added',
  description: 'Triggers when a new Actionstep document metadata record is added.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, fileName: 'brief.pdf', createdTimestamp: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('document_added:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('document_added:lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('document_added:lastPoll') as string) || new Date(0).toISOString()
    const result = await actionstepRequest(context.auth, '/documents', { query: { orderBy: '-createdTimestamp', pageSize: 100 } })
    await context.store.put('document_added:lastPoll', new Date().toISOString())
    return (recordsFromResponse(result, 'documents') as JsonObject[]).filter(record => {
      const candidate = record.createdTimestamp ?? record.created_at
      return typeof candidate !== 'undefined' && new Date(candidate as string) > new Date(lastPoll)
    })
  },
})

function restHookIdFromResponse(response: unknown) {
  if (!isRecord(response)) return null
  const value = response.resthook ?? response.restHook ?? response.resthooks
  if (isRecord(value)) return String(value.id ?? value.resthookId ?? value.href ?? '')
  if (Array.isArray(value) && isRecord(value[0])) return String(value[0].id ?? value[0].resthookId ?? value[0].href ?? '')
  if (response.id) return String(response.id)
  return null
}

const restHookEventReceivedTrigger = createTrigger({
  name: 'rest_hook_event_received',
  displayName: 'REST Hook Event Received',
  description: 'Subscribe to an Actionstep REST Hook event and receive its webhook payload.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    eventName: Property.StaticDropdown({
      displayName: 'Event Name',
      required: true,
      options: { options: REST_HOOK_EVENTS.map(event => ({ label: event, value: event })) },
    }),
  },
  sampleData: { eventName: 'ActionUpdated', actionId: 123, timestamp: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    const { eventName } = context.propsValue as unknown as { eventName: string }
    const result = await actionstepRequest(context.auth, '/resthooks', {
      method: 'POST',
      body: { resthooks: { eventName, targetUrl: context.webhookUrl } },
    })
    const restHookId = restHookIdFromResponse(result)
    if (restHookId) await context.store.put('restHookId', restHookId)
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    const restHookId = await context.store.get('restHookId') as string | null
    if (restHookId) {
      try {
        await actionstepRequest(context.auth, `/resthooks/${restHookId}`, { method: 'DELETE' })
      } catch {
        // Best-effort cleanup. The hook may already have been removed in Actionstep.
      }
    }
    await context.store.delete('restHookId')
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const actionstep = createPiece({
  displayName: 'Actionstep',
  description: 'Legal practice management for matters, participants, documents, tasks, time entries, file notes, and REST Hook events.',
  logoUrl: 'https://weavz.io/integrations/actionstep.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Actionstep account with OAuth2. The token response api_endpoint is used for REST calls when available.',
    required: true,
    authUrl: 'https://go.actionstep.com/api/oauth/authorize',
    tokenUrl: 'https://api.actionstep.com/api/oauth/token',
    scope: [],
  }),
  actions: [
    listMattersAction,
    getMatterAction,
    createMatterAction,
    updateMatterAction,
    deleteMatterAction,
    listParticipantsAction,
    getParticipantAction,
    createParticipantAction,
    updateParticipantAction,
    deleteParticipantAction,
    listScopedAction('list_tasks', 'List Tasks', 'List Actionstep tasks.', '/tasks'),
    jsonBodyAction('create_task', 'Create Task', 'Create an Actionstep task using the official tasks payload.', '/tasks'),
    updateTaskAction,
    deleteTaskAction,
    listScopedAction('list_documents', 'List Documents Metadata', 'List Actionstep document metadata only; this action does not download document bodies.', '/documents'),
    updateDocumentAction,
    deleteDocumentAction,
    listScopedAction('list_time_entries', 'List Time Entries', 'List Actionstep time entries.', '/timeentries'),
    jsonBodyAction('create_time_entry', 'Create Time Entry', 'Create an Actionstep time entry using the official time entries payload.', '/timeentries'),
    updateTimeEntryAction,
    deleteTimeEntryAction,
    listScopedAction('list_file_notes', 'List File Notes', 'List Actionstep file notes.', '/filenotes'),
    jsonBodyAction('create_file_note', 'Create File Note', 'Create an Actionstep file note using the official file notes payload.', '/filenotes'),
    updateFileNoteAction,
    deleteFileNoteAction,
    getReportingDownloadUrlAction,
    createRestHookAction,
    listRestHooksAction,
    deleteRestHookAction,
    customApiCallAction,
  ],
  triggers: [matterUpdatedTrigger, documentAddedTrigger, restHookEventReceivedTrigger],
})
