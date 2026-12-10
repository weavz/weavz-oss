import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type BasicAuthValue = { username?: string; password?: string; props?: { username?: string; password?: string } }

const BASE_URL = 'https://api.prontoforms.com'

function authHeader(auth: unknown) {
  const value = (auth ?? {}) as BasicAuthValue
  const username = value.props?.username ?? value.username
  const password = value.props?.password ?? value.password
  if (!username || !password) throw new Error('TrueContext API Key ID and API Key Secret are required.')
  return `Basic ${btoa(`${username}:${password}`)}`
}

function hasValue(value: unknown) {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(`${fieldName} must be a JSON object.`)
  return parsed as JsonObject
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) search.append(key, String(item))
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function trueContextRequest(auth: unknown, path: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: authHeader(auth),
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`TrueContext API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result as JsonObject[]
  if (!result || typeof result !== 'object') return []
  const value = result as JsonObject
  for (const key of ['data', 'items', 'results', 'forms', 'formSpaces', 'documents', 'resources', 'sources', 'users', 'groups']) {
    if (Array.isArray(value[key])) return value[key] as JsonObject[]
  }
  return []
}

function recordTime(record: JsonObject) {
  for (const key of ['updatedAt', 'updated_at', 'modifiedAt', 'modified_at', 'createdAt', 'created_at', 'dateUpdated', 'dateCreated']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

function listAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in TrueContext with documented filters.`,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false }),
      pageSize: Property.Number({ displayName: 'Page Size', required: false }),
      filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented query parameters.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return trueContextRequest(context.auth, path, 'GET', undefined, {
        page: props.page,
        pageSize: props.pageSize,
        ...parseJsonObject(props.filters, 'Additional Filters'),
      })
    },
  })
}

function getAction(name: string, displayName: string, path: string) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in TrueContext by exact ID.`,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: 'ID', required: true }) },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return trueContextRequest(context.auth, path.replace('{id}', encodeURIComponent(id)))
    },
  })
}

function idBodyAction(name: string, displayName: string, method: HttpMethod, path: string, idRequired = true) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in TrueContext using the documented endpoint.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: idRequired }),
      body: Property.Json({ displayName: 'Body', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as { id?: string; body?: unknown }
      const resolved = props.id ? path.replace('{id}', encodeURIComponent(props.id)) : path
      return trueContextRequest(context.auth, resolved, method, hasValue(props.body) ? parseJsonObject(props.body, 'Body') : undefined)
    },
  })
}

function formspacePath(path: string, formSpaceId: string, id?: string, secondId?: string) {
  return path
    .replace('{formSpaceId}', encodeURIComponent(formSpaceId))
    .replace('{id}', encodeURIComponent(id ?? ''))
    .replace('{secondId}', encodeURIComponent(secondId ?? ''))
}

function formspaceAction(name: string, displayName: string, method: HttpMethod, path: string, needsSecondId = false) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in TrueContext for a specific FormSpace or form resource.`,
    requireAuth: true,
    props: {
      formSpaceId: Property.ShortText({ displayName: 'FormSpace ID', required: true }),
      id: Property.ShortText({ displayName: 'ID', required: path.includes('{id}') }),
      secondId: Property.ShortText({ displayName: 'Second ID', required: needsSecondId }),
      body: Property.Json({ displayName: 'Body', required: method !== 'GET' && method !== 'DELETE' }),
      filters: Property.Json({ displayName: 'Additional Filters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { formSpaceId: string; id?: string; secondId?: string; body?: unknown; filters?: unknown }
      return trueContextRequest(
        context.auth,
        formspacePath(path, props.formSpaceId, props.id, props.secondId),
        method,
        hasValue(props.body) ? parseJsonObject(props.body, 'Body') : undefined,
        parseJsonObject(props.filters, 'Additional Filters'),
      )
    },
  })
}

const dispatchFormAction = createAction({
  name: 'dispatch_form',
  displayName: 'Dispatch Form',
  description: 'Dispatch a TrueContext form to a user using the documented /data/dispatch endpoint.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Body', required: true }) },
  async run(context) {
    return trueContextRequest(context.auth, '/api/1.1/data/dispatch', 'POST', parseJsonObject(context.propsValue.body, 'Body'))
  },
})

const reexecuteDestinationsAction = createAction({
  name: 'reexecute_form_submission_destinations',
  displayName: 'Re-execute Form Submission Destinations',
  description: 'Re-execute all data destinations for a TrueContext form submission.',
  requireAuth: true,
  props: { dataId: Property.ShortText({ displayName: 'Data ID', required: true }) },
  async run(context) {
    const { dataId } = context.propsValue as { dataId: string }
    return trueContextRequest(context.auth, `/api/1.1/data/${encodeURIComponent(dataId)}/destinations/execute`, 'POST')
  },
})

const submissionTrigger = createTrigger({
  name: 'form_submission_created_or_updated',
  displayName: 'Form Submission Created or Updated',
  description: 'Poll TrueContext form submissions after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    filters: Property.Json({ displayName: 'Additional Filters', required: false }),
  },
  sampleData: { id: 'data_123', updatedAt: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('data:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('data:lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('data:lastPoll') as string) || new Date().toISOString()
    const result = await trueContextRequest(context.auth, '/api/1.1/data', 'GET', undefined, {
      pageSize: context.propsValue.pageSize ?? 100,
      ...parseJsonObject(context.propsValue.filters, 'Additional Filters'),
    })
    await context.store.put('data:lastPoll', new Date().toISOString())
    const since = new Date(lastPoll).getTime()
    return extractRecords(result).filter(record => recordTime(record) > since)
  },
})

export const truecontext = createPiece({
  displayName: 'TrueContext',
  description: 'Field forms and dispatch workflows for FormSpaces, forms, submissions, resources, data sources, users, groups, and assignments.',
  logoUrl: 'https://weavz.io/integrations/truecontext.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.BasicAuth({
    displayName: 'TrueContext API Key',
    description: 'Use API Key ID as username and API Key Secret as password. The API still uses api.prontoforms.com.',
    required: true,
    username: { displayName: 'API Key ID' },
    password: { displayName: 'API Key Secret' },
  }),
  actions: [
    listAction('list_formspaces', 'List FormSpaces', '/api/1.1/formspaces'),
    getAction('get_formspace', 'Get FormSpace', '/api/1.1/formspaces/{id}'),
    formspaceAction('list_forms', 'List Forms', 'GET', '/api/1.1/formspaces/{formSpaceId}/forms'),
    formspaceAction('get_form', 'Get Form', 'GET', '/api/1.1/formspaces/{formSpaceId}/forms/{id}'),
    formspaceAction('list_documents', 'List Documents', 'GET', '/api/1.1/formspaces/{formSpaceId}/documents'),
    formspaceAction('list_resources', 'List Resources', 'GET', '/api/1.1/formspaces/{formSpaceId}/resources'),
    formspaceAction('get_resource', 'Get Resource', 'GET', '/api/1.1/formspaces/{formSpaceId}/resources/{id}'),
    formspaceAction('delete_resource', 'Delete Resource', 'DELETE', '/api/1.1/formspaces/{formSpaceId}/resources/{id}'),
    formspaceAction('list_data_sources', 'List Data Sources', 'GET', '/api/1.1/formspaces/{formSpaceId}/sources'),
    formspaceAction('get_data_source', 'Get Data Source', 'GET', '/api/1.1/formspaces/{formSpaceId}/sources/{id}'),
    formspaceAction('delete_data_source', 'Delete Data Source', 'DELETE', '/api/1.1/formspaces/{formSpaceId}/sources/{id}'),
    formspaceAction('fetch_data_source', 'Fetch Data Source', 'POST', '/api/1.1/formspaces/{formSpaceId}/sources/{id}/fetch'),
    formspaceAction('initiate_form_data_export', 'Initiate Form Data Export', 'POST', '/api/1.1/formspaces/{formSpaceId}/forms/{id}/data/export'),
    formspaceAction('get_form_data_export_status', 'Get Form Data Export Status', 'GET', '/api/1.1/formspaces/{formSpaceId}/forms/{id}/data/export/{secondId}', true),
    listAction('list_form_submissions', 'List Form Submissions', '/api/1.1/data'),
    getAction('get_form_submission', 'Get Form Submission', '/api/1.1/data/{id}'),
    idBodyAction('delete_form_submission', 'Delete Form Submission', 'DELETE', '/api/1.1/data/{id}'),
    dispatchFormAction,
    idBodyAction('change_form_submission_assignment', 'Change Form Submission Assignment', 'POST', '/api/1.1/data/{id}/change_assignment'),
    idBodyAction('send_submission_for_editing', 'Send Submission For Editing', 'POST', '/api/1.1/data/{id}/edit'),
    idBodyAction('cancel_submission_editing', 'Cancel Submission Editing', 'POST', '/api/1.1/data/{id}/cancel_edit'),
    idBodyAction('unassign_teamwork_submission', 'Unassign Teamwork Submission', 'POST', '/api/1.1/data/{id}/unassign'),
    idBodyAction('reassign_teamwork_submission', 'Reassign Teamwork Submission', 'POST', '/api/1.1/data/{id}/reassign'),
    reexecuteDestinationsAction,
    listAction('list_users', 'List Users', '/api/1.1/users'),
    idBodyAction('create_user', 'Create User', 'POST', '/api/1.1/users', false),
    getAction('get_user', 'Get User', '/api/1.1/users/{id}'),
    idBodyAction('update_user', 'Update User', 'PUT', '/api/1.1/users/{id}'),
    idBodyAction('delete_user', 'Delete User', 'DELETE', '/api/1.1/users/{id}'),
    listAction('list_groups', 'List Groups', '/api/1.1/groups'),
    idBodyAction('create_group', 'Create Group', 'POST', '/api/1.1/groups', false),
    getAction('get_group', 'Get Group', '/api/1.1/groups/{id}'),
    idBodyAction('update_group', 'Update Group', 'PUT', '/api/1.1/groups/{id}'),
    idBodyAction('delete_group', 'Delete Group', 'DELETE', '/api/1.1/groups/{id}'),
  ],
  triggers: [submissionTrigger],
})
