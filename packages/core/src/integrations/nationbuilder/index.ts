import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type NationBuilderAuth = {
  props?: {
    nationSlug?: string
  }
}

const resources = ['signups', 'donations', 'memberships', 'events', 'tags', 'taggings', 'lists']

const nationBuilderAuth = PieceAuth.OAuth2({
  displayName: 'NationBuilder OAuth2',
  description: 'Connect a NationBuilder nation with OAuth2. Configure app credentials as a Weavz OAuth app; only the nation slug is entered here.',
  required: true,
  authUrl: 'https://{nationSlug}.nationbuilder.com/oauth/authorize',
  tokenUrl: 'https://{nationSlug}.nationbuilder.com/oauth/token',
  scope: ['default'],
  props: {
    nationSlug: Property.ShortText({ displayName: 'Nation Slug', description: 'The subdomain before .nationbuilder.com.', required: true }),
  },
})
;(nationBuilderAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'BODY'

function nationSlug(auth: unknown): string {
  const slug = (auth as NationBuilderAuth | undefined)?.props?.nationSlug?.trim().toLowerCase()
  if (!slug) throw new Error('NationBuilder nation slug is required.')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('NationBuilder nation slug may contain only lowercase letters, numbers, and hyphens.')
  return slug
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function nationBuilderRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(path, `https://${nationSlug(auth)}.nationbuilder.com`)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'NationBuilder OAuth access token')}`,
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`NationBuilder API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const resourceProp = Property.StaticDropdown({
  displayName: 'Resource',
  required: true,
  options: { options: resources.map((value) => ({ label: value, value })) },
})

function queryProps() {
  return {
    resource: resourceProp,
    include: Property.ShortText({ displayName: 'Include', description: 'Comma-separated JSON:API relationships to sideload.', required: false }),
    fields: Property.ShortText({ displayName: 'Sparse Fields', description: 'Fields parameter value, for example first_name,last_name,email.', required: false }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    filters: Property.Json({ displayName: 'Filters', description: 'Object of raw NationBuilder filter query keys and values, for example {"filter[email]":"a@example.org"}.', required: false }),
  }
}

function resourceQuery(props: JsonObject): JsonObject {
  const resource = String(props.resource)
  return {
    include: props.include,
    [`fields[${resource}]`]: props.fields,
    sort: props.sort,
    'page[size]': props.pageSize,
    'page[number]': props.pageNumber,
    ...(props.filters && typeof props.filters === 'object' && !Array.isArray(props.filters) ? props.filters as JsonObject : {}),
  }
}

const listResourceAction = createAction({
  name: 'list_resource',
  displayName: 'List Resource',
  description: 'List a supported NationBuilder API v2 resource with filters, sparse fields, sorting, and pagination.',
  requireAuth: true,
  props: queryProps(),
  async run(context) {
    const props = context.propsValue as JsonObject
    return nationBuilderRequest(context.auth, `/api/v2/${props.resource}`, { query: resourceQuery(props) })
  },
})

const getResourceAction = createAction({
  name: 'get_resource',
  displayName: 'Get Resource',
  description: 'Get one NationBuilder API v2 resource by ID.',
  requireAuth: true,
  props: {
    resource: resourceProp,
    id: Property.ShortText({ displayName: 'ID', required: true }),
    include: Property.ShortText({ displayName: 'Include', required: false }),
    fields: Property.ShortText({ displayName: 'Sparse Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { id: string }
    return nationBuilderRequest(context.auth, `/api/v2/${props.resource}/${encodeURIComponent(props.id)}`, { query: resourceQuery(props) })
  },
})

function writeResourceAction(name: string, displayName: string, method: string, description: string, requireId: boolean) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      resource: resourceProp,
      ...(requireId ? { id: Property.ShortText({ displayName: 'ID', required: true }) } : {}),
      data: Property.Json({ displayName: 'JSON:API Body', description: 'NationBuilder JSON:API request body.', required: method !== 'DELETE' }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { id?: string; data?: JsonObject }
      const suffix = requireId ? `/${encodeURIComponent(String(props.id))}` : ''
      return nationBuilderRequest(context.auth, `/api/v2/${props.resource}${suffix}`, { method, body: props.data })
    },
  })
}

const createResourceAction = writeResourceAction('create_resource', 'Create Resource', 'POST', 'Create a NationBuilder API v2 resource such as signup, donation, membership, event, or tag.', false)
const updateResourceAction = writeResourceAction('update_resource', 'Update Resource', 'PATCH', 'Update a NationBuilder API v2 resource by ID.', true)
const deleteResourceAction = writeResourceAction('delete_resource', 'Delete Resource', 'DELETE', 'Delete a NationBuilder API v2 resource by ID where the API permits deletion.', true)

const newResourceTrigger = createTrigger({
  name: 'new_or_updated_resource',
  displayName: 'New Or Updated Resource',
  description: 'Poll a NationBuilder resource and emit newly seen IDs. Use filters/sort to target created or updated records.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resource: resourceProp,
    sort: Property.ShortText({ displayName: 'Sort', required: false, defaultValue: '-created_at' }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
    filters: Property.Json({ displayName: 'Filters', required: false }),
  },
  sampleData: {},
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const result = await nationBuilderRequest(context.auth, `/api/v2/${props.resource}`, { query: resourceQuery({ ...props, pageNumber: 1 }) })
    await context.store.put('nationbuilderSeenIds', idsFromJsonApi(result))
  },
  async onDisable(context) {
    await context.store.delete('nationbuilderSeenIds')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const result = await nationBuilderRequest(context.auth, `/api/v2/${props.resource}`, { query: resourceQuery({ ...props, pageNumber: 1 }) })
    const items = dataFromJsonApi(result)
    const previous = new Set((await context.store.get<string[]>('nationbuilderSeenIds')) ?? [])
    await context.store.put('nationbuilderSeenIds', items.map((item) => String(item.id ?? '')).filter(Boolean))
    return items.filter((item) => {
      const id = String(item.id ?? '')
      return id && !previous.has(id)
    })
  },
})

function dataFromJsonApi(value: unknown): JsonObject[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const data = (value as JsonObject).data
  if (Array.isArray(data)) return data.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item))
  if (data && typeof data === 'object' && !Array.isArray(data)) return [data as JsonObject]
  return []
}

function idsFromJsonApi(value: unknown): string[] {
  return dataFromJsonApi(value).map((item) => String(item.id ?? '')).filter(Boolean)
}

export const nationbuilder = createPiece({
  displayName: 'NationBuilder',
  description: 'Advocacy, donor, membership, and community operations through NationBuilder API v2.',
  logoUrl: 'https://weavz.io/integrations/nationbuilder.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.MARKETING],
  auth: nationBuilderAuth,
  actions: [listResourceAction, getResourceAction, createResourceAction, updateResourceAction, deleteResourceAction],
  triggers: [newResourceTrigger],
})
