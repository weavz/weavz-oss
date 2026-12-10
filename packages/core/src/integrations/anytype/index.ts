import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AnytypeAuth = {
  apiKey: string
  baseUrl: string
}

function getAuth(auth: unknown): AnytypeAuth {
  const props = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: Partial<AnytypeAuth> }).props : auth as Partial<AnytypeAuth> | undefined
  if (!props?.apiKey) throw new Error('Anytype API key is required.')
  return { apiKey: props.apiKey, baseUrl: props.baseUrl || 'http://localhost:31009' }
}

function normalizeBaseUrl(baseUrl: string): string {
  const url = new URL(baseUrl)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Anytype base URL must use HTTP or HTTPS.')
  const hostname = url.hostname.toLowerCase()
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname)) {
    throw new Error('Anytype Local API base URL must point to localhost.')
  }
  return url.toString().replace(/\/$/, '')
}

async function anytypeRequest(auth: AnytypeAuth, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${normalizeBaseUrl(auth.baseUrl)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Anytype Local API error (${response.status}): ${text}`)
  return data
}

const spaceId = Property.ShortText({ displayName: 'Space ID', required: true })

const listSpaces = createAction({
  name: 'list_spaces',
  displayName: 'List Spaces',
  description: 'List Anytype spaces.',
  requireAuth: true,
  props: {},
  async run(context) {
    return anytypeRequest(getAuth(context.auth), '/v1/spaces')
  },
})

const searchGlobal = createAction({
  name: 'search_global',
  displayName: 'Search',
  description: 'Search Anytype objects.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    return anytypeRequest(getAuth(context.auth), '/v1/search', 'POST', context.propsValue as unknown as Record<string, unknown>)
  },
})

const listObjects = createAction({
  name: 'list_objects',
  displayName: 'List Objects',
  description: 'List objects in an Anytype space.',
  requireAuth: true,
  props: { spaceId },
  async run(context) {
    const { spaceId } = context.propsValue as unknown as { spaceId: string }
    return anytypeRequest(getAuth(context.auth), `/v1/spaces/${encodeURIComponent(spaceId)}/objects`)
  },
})

const getObject = createAction({
  name: 'get_object',
  displayName: 'Get Object',
  description: 'Get an Anytype object.',
  requireAuth: true,
  props: {
    spaceId,
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
  },
  async run(context) {
    const { spaceId, objectId } = context.propsValue as unknown as { spaceId: string; objectId: string }
    return anytypeRequest(getAuth(context.auth), `/v1/spaces/${encodeURIComponent(spaceId)}/objects/${encodeURIComponent(objectId)}`)
  },
})

const createObject = createAction({
  name: 'create_object',
  displayName: 'Create Object',
  description: 'Create an Anytype object.',
  requireAuth: true,
  props: {
    spaceId,
    fields: Property.Json({ displayName: 'Object Body', required: true }),
  },
  async run(context) {
    const { spaceId, fields } = context.propsValue as unknown as { spaceId: string; fields: Record<string, unknown> }
    return anytypeRequest(getAuth(context.auth), `/v1/spaces/${encodeURIComponent(spaceId)}/objects`, 'POST', fields)
  },
})

const updateObject = createAction({
  name: 'update_object',
  displayName: 'Update Object',
  description: 'Update an Anytype object.',
  requireAuth: true,
  props: {
    spaceId,
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const { spaceId, objectId, fields } = context.propsValue as unknown as { spaceId: string; objectId: string; fields: Record<string, unknown> }
    return anytypeRequest(getAuth(context.auth), `/v1/spaces/${encodeURIComponent(spaceId)}/objects/${encodeURIComponent(objectId)}`, 'PATCH', fields)
  },
})

const deleteObject = createAction({
  name: 'delete_object',
  displayName: 'Delete Object',
  description: 'Delete an Anytype object.',
  requireAuth: true,
  props: {
    spaceId,
    objectId: Property.ShortText({ displayName: 'Object ID', required: true }),
  },
  async run(context) {
    const { spaceId, objectId } = context.propsValue as unknown as { spaceId: string; objectId: string }
    return anytypeRequest(getAuth(context.auth), `/v1/spaces/${encodeURIComponent(spaceId)}/objects/${encodeURIComponent(objectId)}`, 'DELETE')
  },
})

const addObjectsToList = createAction({
  name: 'add_objects_to_list',
  displayName: 'Add Objects To List',
  description: 'Add objects to an Anytype list.',
  requireAuth: true,
  props: {
    spaceId,
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    objectIds: Property.Array({ displayName: 'Object IDs', required: true }),
  },
  async run(context) {
    const { spaceId, listId, objectIds } = context.propsValue as unknown as { spaceId: string; listId: string; objectIds: unknown[] }
    return anytypeRequest(getAuth(context.auth), `/v1/spaces/${encodeURIComponent(spaceId)}/lists/${encodeURIComponent(listId)}/objects`, 'POST', { objectIds })
  },
})

export const anytype = createPiece({
  displayName: 'Anytype',
  description: 'Use the Anytype Local API for spaces, search, objects, and list capture.',
  logoUrl: 'https://weavz.io/integrations/anytype.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Anytype Local API',
    description: 'Anytype Local API key and base URL.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Default local API URL, such as http://localhost:31009.', required: true, defaultValue: 'http://localhost:31009' }),
    },
  }),
  actions: [listSpaces, searchGlobal, listObjects, getObject, createObject, updateObject, deleteObject, addObjectsToList],
  triggers: [],
})
