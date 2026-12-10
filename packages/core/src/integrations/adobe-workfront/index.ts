import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type WorkfrontAuth = {
  baseUrl: string
  sessionId: string
  apiVersion?: string
}

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function getAuth(auth: unknown): WorkfrontAuth {
  const props = typeof auth === 'object' && auth && 'props' in auth
    ? (auth as { props?: WorkfrontAuth }).props
    : auth as WorkfrontAuth | undefined
  if (!props?.baseUrl) throw new Error('Workfront Base URL is required.')
  if (!props.sessionId) throw new Error('Workfront Session ID or OAuth access token is required.')
  return props
}

function cleanWorkfrontBaseUrl(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'https:') throw new Error('Workfront Base URL must use https://.')
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Workfront Base URL must be an origin only, without credentials, path, query, or fragment.')
  }
  const hostname = url.hostname.toLowerCase()
  if (!hostname.endsWith('.workfront.com') && !hostname.endsWith('.workfront.adobe.com')) {
    throw new Error('Workfront Base URL must be a Workfront SaaS host.')
  }
  return url.origin
}

function apiVersion(value?: string): string {
  const version = value?.trim() || 'v21.0'
  if (!/^v\d+(?:\.\d+)?$/.test(version)) throw new Error('Workfront API Version must look like v21.0.')
  return version
}

function baseUrl(auth: WorkfrontAuth): string {
  return `${cleanWorkfrontBaseUrl(auth.baseUrl)}/attask/api/${apiVersion(auth.apiVersion)}`
}

function addQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text.trim()) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function workfrontRequest(auth: WorkfrontAuth, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${baseUrl(auth)}${path}`)
  addQuery(url, options.query)
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      SessionID: auth.sessionId,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Adobe Workfront API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function parseJsonObject(value?: unknown): Record<string, unknown> | undefined {
  if (!value) return undefined
  if (typeof value === 'string') return JSON.parse(value)
  return value as Record<string, unknown>
}

const searchObjectsAction = createAction({
  name: 'search_objects',
  displayName: 'Search Objects',
  description: 'Search Workfront objects with API filter parameters.',
  requireAuth: true,
  props: {
    objectCode: Property.ShortText({ displayName: 'Object Code', description: 'For example project, task, issue, user, document.', required: true }),
    filters: Property.Json({ displayName: 'Filters', description: 'Workfront search query parameters, including modifiers such as name_Mod.', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { objectCode: string; filters?: unknown; fields?: string; limit?: number }
    return workfrontRequest(getAuth(context.auth), `/${encodeURIComponent(props.objectCode)}/search`, {
      query: { ...parseJsonObject(props.filters), fields: props.fields, $$LIMIT: props.limit ?? 50 },
    })
  },
})

const getObjectAction = createAction({
  name: 'get_object',
  displayName: 'Get Object',
  description: 'Retrieve a Workfront object by object code and ID.',
  requireAuth: true,
  props: {
    objectCode: Property.ShortText({ displayName: 'Object Code', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { objectCode: string; objectId: string; fields?: string }
    return workfrontRequest(getAuth(context.auth), `/${encodeURIComponent(props.objectCode)}/${encodeURIComponent(props.objectId)}`, {
      query: { fields: props.fields },
    })
  },
})

const createObjectAction = createAction({
  name: 'create_object',
  displayName: 'Create Object',
  description: 'Create a Workfront object with explicit fields.',
  requireAuth: true,
  props: {
    objectCode: Property.ShortText({ displayName: 'Object Code', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { objectCode: string; fields: Record<string, unknown> }
    return workfrontRequest(getAuth(context.auth), `/${encodeURIComponent(props.objectCode)}`, { method: 'POST', query: props.fields })
  },
})

const updateObjectAction = createAction({
  name: 'update_object',
  displayName: 'Update Object',
  description: 'Update a Workfront object by object code and ID.',
  requireAuth: true,
  props: {
    objectCode: Property.ShortText({ displayName: 'Object Code', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { objectCode: string; objectId: string; fields: Record<string, unknown> }
    return workfrontRequest(getAuth(context.auth), `/${encodeURIComponent(props.objectCode)}/${encodeURIComponent(props.objectId)}`, {
      method: 'PUT',
      query: props.fields,
    })
  },
})

const deleteObjectAction = createAction({
  name: 'delete_object',
  displayName: 'Delete Object',
  description: 'Delete a Workfront object by object code and ID.',
  requireAuth: true,
  props: {
    objectCode: Property.ShortText({ displayName: 'Object Code', required: true }),
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { objectCode: string; objectId: string; confirmDelete?: boolean }
    if (props.confirmDelete !== true) throw new Error('Deleting a Workfront object requires confirmation.')
    return workfrontRequest(getAuth(context.auth), `/${encodeURIComponent(props.objectCode)}/${encodeURIComponent(props.objectId)}`, { method: 'DELETE' })
  },
})

export const adobeWorkfront = createPiece({
  displayName: 'Adobe Workfront',
  description: 'Search and manage Workfront projects, tasks, issues, users, and documents through the Workfront API.',
  logoUrl: 'https://weavz.io/integrations/adobe-workfront.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Workfront Session',
    description: 'Provide your Workfront base URL and a SessionID-compatible token. Adobe recommends OAuth2/JWT-issued tokens rather than legacy API keys.',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Workfront Base URL', description: 'For example https://example.my.workfront.adobe.com.', required: true }),
      sessionId: PieceAuth.SecretText({ displayName: 'Session ID / OAuth Access Token', required: true }),
      apiVersion: Property.ShortText({ displayName: 'API Version', description: 'Defaults to v21.0.', required: false }),
    },
  }),
  actions: [searchObjectsAction, getObjectAction, createObjectAction, updateObjectAction, deleteObjectAction],
  triggers: [],
})
