import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type SwaggerHubConnection = {
  apiKey: string
  apiBaseUrl?: string
}

type RequestBody = Record<string, unknown> | unknown[] | string
type SpecKind = 'api' | 'domain' | 'all'

const BASE_URL = 'https://api.swaggerhub.com'

const authMarkdown = `
## SwaggerHub API Setup

Create a SwaggerHub API key in account settings and paste it here.

SwaggerHub Registry API expects this key in the \`Authorization\` request header.
`

export const swaggerhubAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'SwaggerHub API key. Sent as the Authorization request header.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional override for SwaggerHub On-Premise. Defaults to https://api.swaggerhub.com.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      const connection = getAuth(auth)
      const response = await fetch(`${baseUrl(connection)}/apis?limit=1`, {
        method: 'GET',
        headers: requestHeaders(connection),
      })
      if (response.ok) return { valid: true }
      return { valid: false, error: `SwaggerHub API returned HTTP ${response.status}: ${await response.text()}` }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate SwaggerHub API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): SwaggerHubConnection {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: SwaggerHubConnection }).props
    : auth as SwaggerHubConnection | undefined
  if (!value?.apiKey) throw new Error('SwaggerHub API key is required.')
  return value
}

function baseUrl(auth: SwaggerHubConnection): string {
  return (auth.apiBaseUrl || BASE_URL).replace(/\/+$/, '')
}

function requestHeaders(auth: SwaggerHubConnection, options?: { hasBody?: boolean; contentType?: string; accept?: string }): Record<string, string> {
  return {
    Authorization: auth.apiKey,
    Accept: options?.accept ?? 'application/json',
    ...(options?.hasBody ? { 'Content-Type': options.contentType ?? 'application/json' } : {}),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) query.append(key, String(item))
      }
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

async function swaggerhubRequest(
  auth: SwaggerHubConnection,
  path: string,
  method = 'GET',
  body?: RequestBody,
  queryParams?: Record<string, unknown>,
  options?: { contentType?: string; accept?: string },
) {
  if (!path.startsWith('/')) throw new Error('SwaggerHub API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method,
    headers: requestHeaders(auth, { hasBody, contentType: options?.contentType, accept: options?.accept }),
    ...(hasBody ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`SwaggerHub API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function searchProps() {
  return {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'ALL',
      options: {
        options: [
          { label: 'All', value: 'ALL' },
          { label: 'Published', value: 'PUBLISHED' },
          { label: 'Unpublished', value: 'UNPUBLISHED' },
        ],
      },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'NAME',
      options: {
        options: [
          { label: 'Name', value: 'NAME' },
          { label: 'Updated', value: 'UPDATED' },
          { label: 'Created', value: 'CREATED' },
          { label: 'Owner', value: 'OWNER' },
          { label: 'Best Match', value: 'BEST_MATCH' },
          { label: 'Title', value: 'TITLE' },
        ],
      },
    }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      defaultValue: 'ASC',
      options: {
        options: [
          { label: 'Ascending', value: 'ASC' },
          { label: 'Descending', value: 'DESC' },
        ],
      },
    }),
  }
}

function definitionProps(kind: 'api' | 'domain') {
  return {
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    name: Property.ShortText({ displayName: kind === 'api' ? 'API Name' : 'Domain Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'json',
      options: {
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'YAML', value: 'yaml' },
          { label: 'Default', value: 'default' },
        ],
      },
    }),
    resolved: Property.Checkbox({ displayName: 'Resolved', required: false }),
    flatten: Property.Checkbox({ displayName: 'Flatten', required: false }),
  }
}

function pathBase(kind: 'api' | 'domain', owner: string, name: string, version?: string) {
  const root = kind === 'api' ? 'apis' : 'domains'
  const encodedName = encodeSegment(name)
  const base = `/${root}/${encodeSegment(owner)}/${encodedName}`
  return version ? `${base}/${encodeSegment(version)}` : base
}

function definitionPath(kind: 'api' | 'domain', owner: string, name: string, version: string, format?: string) {
  const base = pathBase(kind, owner, name, version)
  if (format === 'yaml') return `${base}/${kind === 'api' ? 'swagger' : 'domain'}.yaml`
  if (format === 'json') return `${base}/${kind === 'api' ? 'swagger' : 'domain'}.json`
  return base
}

function specRecords(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(data)
  const candidates = [object?.apis, object?.domains, object?.templates, object?.results, object?.items]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return []
}

function specId(spec: Record<string, unknown>, fallback: string): string {
  const props = Array.isArray(spec.properties) ? spec.properties.filter((item): item is Record<string, unknown> => Boolean(objectValue(item))) : []
  const property = (type: string) => props.find((item) => item.type === type)?.value
  const owner = spec.owner ?? property('X-Owner')
  const name = property('X-Name') ?? spec.slug ?? spec.api ?? spec.domain ?? spec.name
  const version = spec.version ?? property('X-Version') ?? spec.defaultVersion
  return [owner, name, version].filter(hasValue).map(String).join('/') || String(spec.url ?? fallback)
}

function specTimestamp(spec: Record<string, unknown>): string {
  const props = Array.isArray(spec.properties) ? spec.properties.filter((item): item is Record<string, unknown> => Boolean(objectValue(item))) : []
  const property = (type: string) => props.find((item) => item.type === type)?.value
  const value = spec.updatedAt ?? spec.modified ?? spec.lastModified ?? property('X-Modified') ?? property('X-Created')
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

const searchSpecsAction = createAction({
  name: 'search_specs',
  displayName: 'Search Specs',
  description: 'Search APIs, domains, and templates in SwaggerHub APIs.json format',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { query?: string; page?: number; limit?: number; queryParams?: Record<string, unknown> }
    return swaggerhubRequest(getAuth(context.auth), '/specs', 'GET', undefined, {
      ...objectValue(props.queryParams),
      query: props.query,
      page: props.page,
      limit: props.limit,
    })
  },
})

const searchApisAction = createAction({
  name: 'search_apis',
  displayName: 'Search APIs',
  description: 'Search SwaggerHub APIs',
  requireAuth: true,
  props: searchProps(),
  async run(context) {
    return swaggerhubRequest(getAuth(context.auth), '/apis', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

const searchDomainsAction = createAction({
  name: 'search_domains',
  displayName: 'Search Domains',
  description: 'Search SwaggerHub domains',
  requireAuth: true,
  props: searchProps(),
  async run(context) {
    return swaggerhubRequest(getAuth(context.auth), '/domains', 'GET', undefined, context.propsValue as Record<string, unknown>)
  },
})

function ownerListAction(name: string, displayName: string, kind: 'api' | 'domain') {
  return createAction({
    name,
    displayName,
    description: `List ${displayName.toLowerCase()} for an owner`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; page?: number; limit?: number }
      return swaggerhubRequest(getAuth(context.auth), `/${kind === 'api' ? 'apis' : 'domains'}/${encodeSegment(props.owner)}`, 'GET', undefined, {
        page: props.page,
        limit: props.limit,
      })
    },
  })
}

function versionsAction(name: string, displayName: string, kind: 'api' | 'domain') {
  return createAction({
    name,
    displayName,
    description: `List versions for a SwaggerHub ${kind}`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      name: Property.ShortText({ displayName: kind === 'api' ? 'API Name' : 'Domain Name', required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; name: string }
      return swaggerhubRequest(getAuth(context.auth), pathBase(kind, props.owner, props.name))
    },
  })
}

function getDefinitionAction(name: string, displayName: string, kind: 'api' | 'domain') {
  return createAction({
    name,
    displayName,
    description: `Get a SwaggerHub ${kind} definition as JSON, YAML, or default format`,
    requireAuth: true,
    props: definitionProps(kind),
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; name: string; version: string; format?: string; resolved?: boolean; flatten?: boolean }
      return swaggerhubRequest(
        getAuth(context.auth),
        definitionPath(kind, props.owner, props.name, props.version, props.format || 'json'),
        'GET',
        undefined,
        { resolved: props.resolved, flatten: props.flatten },
        { accept: props.format === 'yaml' ? 'application/yaml' : 'application/json' },
      )
    },
  })
}

function saveDefinitionAction(name: string, displayName: string, kind: 'api' | 'domain') {
  return createAction({
    name,
    displayName,
    description: `Create or update a SwaggerHub ${kind} definition`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      name: Property.ShortText({ displayName: kind === 'api' ? 'API Name' : 'Domain Name', required: true }),
      version: Property.ShortText({ displayName: 'Version', required: false }),
      isPrivate: Property.Checkbox({ displayName: 'Private', required: false }),
      force: Property.Checkbox({ displayName: 'Force Update', required: false }),
      definitionFormat: Property.StaticDropdown({
        displayName: 'Definition Format',
        required: false,
        defaultValue: 'application/json',
        options: {
          options: [
            { label: 'JSON', value: 'application/json' },
            { label: 'YAML', value: 'application/yaml' },
          ],
        },
      }),
      definition: Property.LongText({ displayName: 'Definition', description: 'Raw OpenAPI/AsyncAPI/domain definition as JSON or YAML.', required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as {
        owner: string
        name: string
        version?: string
        isPrivate?: boolean
        force?: boolean
        definitionFormat?: string
        definition: string
      }
      return swaggerhubRequest(getAuth(context.auth), pathBase(kind, props.owner, props.name), 'POST', props.definition, {
        isPrivate: props.isPrivate,
        version: props.version,
        force: props.force,
      }, { contentType: props.definitionFormat || 'application/json' })
    },
  })
}

function simpleSpecAction(actionName: string, displayName: string, kind: 'api' | 'domain', method: string, suffix = '') {
  return createAction({
    name: actionName,
    displayName,
    description: `${displayName} in SwaggerHub`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      name: Property.ShortText({ displayName: kind === 'api' ? 'API Name' : 'Domain Name', required: true }),
      version: Property.ShortText({ displayName: 'Version', required: suffix.includes('{version}') }),
      body: Property.Json({ displayName: 'Body', required: false }),
      queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; name: string; version?: string; body?: RequestBody; queryParams?: Record<string, unknown> }
      const version = suffix.includes('{version}') ? props.version : undefined
      const path = `${pathBase(kind, props.owner, props.name, version)}${suffix.replace('{version}', '').replace(/^\/?$/, '') ? `/${suffix.replace('{version}/', '').replace('{version}', '')}` : ''}`
      return swaggerhubRequest(getAuth(context.auth), path, method, props.body, objectValue(props.queryParams))
    },
  })
}

const listOwnerApisAction = ownerListAction('list_owner_apis', 'Owner APIs', 'api')
const listOwnerDomainsAction = ownerListAction('list_owner_domains', 'Owner Domains', 'domain')
const listApiVersionsAction = versionsAction('list_api_versions', 'API Versions', 'api')
const listDomainVersionsAction = versionsAction('list_domain_versions', 'Domain Versions', 'domain')
const getApiDefinitionAction = getDefinitionAction('get_api_definition', 'Get API Definition', 'api')
const getDomainDefinitionAction = getDefinitionAction('get_domain_definition', 'Get Domain Definition', 'domain')
const saveApiDefinitionAction = saveDefinitionAction('save_api_definition', 'Save API Definition', 'api')
const saveDomainDefinitionAction = saveDefinitionAction('save_domain_definition', 'Save Domain Definition', 'domain')

const deleteApiAction = simpleSpecAction('delete_api', 'Delete API', 'api', 'DELETE')
const deleteApiVersionAction = simpleSpecAction('delete_api_version', 'Delete API Version', 'api', 'DELETE', '{version}')
const cloneApiVersionAction = simpleSpecAction('clone_api_version', 'Clone API Version', 'api', 'POST', '{version}/clone')
const forkApiVersionAction = simpleSpecAction('fork_api_version', 'Fork API Version', 'api', 'POST', '{version}/fork')
const deleteDomainAction = simpleSpecAction('delete_domain', 'Delete Domain', 'domain', 'DELETE')
const deleteDomainVersionAction = simpleSpecAction('delete_domain_version', 'Delete Domain Version', 'domain', 'DELETE', '{version}')
const cloneDomainVersionAction = simpleSpecAction('clone_domain_version', 'Clone Domain Version', 'domain', 'POST', '{version}/clone')
const forkDomainVersionAction = simpleSpecAction('fork_domain_version', 'Fork Domain Version', 'domain', 'POST', '{version}/fork')

function settingsAction(actionName: string, displayName: string, kind: 'api' | 'domain', setting: 'default' | 'lifecycle' | 'private', method: string) {
  return createAction({
    name: actionName,
    displayName,
    description: `${displayName} for a SwaggerHub ${kind}`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      name: Property.ShortText({ displayName: kind === 'api' ? 'API Name' : 'Domain Name', required: true }),
      version: Property.ShortText({ displayName: 'Version', required: setting !== 'default' }),
      body: Property.Json({ displayName: 'Body', required: method !== 'GET' }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; name: string; version?: string; body?: RequestBody }
      const base = setting === 'default' ? pathBase(kind, props.owner, props.name) : pathBase(kind, props.owner, props.name, props.version)
      return swaggerhubRequest(getAuth(context.auth), `${base}/settings/${setting}`, method, props.body)
    },
  })
}

const getApiDefaultVersionAction = settingsAction('get_api_default_version', 'Get API Default Version', 'api', 'default', 'GET')
const setApiDefaultVersionAction = settingsAction('set_api_default_version', 'Set API Default Version', 'api', 'default', 'PUT')
const getApiLifecycleAction = settingsAction('get_api_lifecycle', 'Get API Lifecycle', 'api', 'lifecycle', 'GET')
const setApiLifecycleAction = settingsAction('set_api_lifecycle', 'Set API Lifecycle', 'api', 'lifecycle', 'PUT')
const getApiVisibilityAction = settingsAction('get_api_visibility', 'Get API Visibility', 'api', 'private', 'GET')
const setApiVisibilityAction = settingsAction('set_api_visibility', 'Set API Visibility', 'api', 'private', 'PUT')
const getDomainDefaultVersionAction = settingsAction('get_domain_default_version', 'Get Domain Default Version', 'domain', 'default', 'GET')
const setDomainDefaultVersionAction = settingsAction('set_domain_default_version', 'Set Domain Default Version', 'domain', 'default', 'PUT')
const getDomainLifecycleAction = settingsAction('get_domain_lifecycle', 'Get Domain Lifecycle', 'domain', 'lifecycle', 'GET')
const setDomainLifecycleAction = settingsAction('set_domain_lifecycle', 'Set Domain Lifecycle', 'domain', 'lifecycle', 'PUT')
const getDomainVisibilityAction = settingsAction('get_domain_visibility', 'Get Domain Visibility', 'domain', 'private', 'GET')
const setDomainVisibilityAction = settingsAction('set_domain_visibility', 'Set Domain Visibility', 'domain', 'private', 'PUT')

const getStandardizationErrorsAction = createAction({
  name: 'get_standardization_errors',
  displayName: 'Get Standardization Errors',
  description: 'Retrieve standardization errors for an API definition',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    api: Property.ShortText({ displayName: 'API Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { owner, api, version } = context.propsValue as unknown as { owner: string; api: string; version: string }
    return swaggerhubRequest(getAuth(context.auth), `${pathBase('api', owner, api, version)}/standardization`)
  },
})

function commentPath(kind: 'api' | 'domain', props: { owner: string; name: string; version: string; commentId?: string; replyId?: string; status?: string }) {
  const root = `${pathBase(kind, props.owner, props.name, props.version)}/comments`
  if (props.commentId && props.replyId) return `${root}/${encodeSegment(props.commentId)}/replies/${encodeSegment(props.replyId)}`
  if (props.commentId && props.status) return `${root}/${encodeSegment(props.commentId)}/status/${encodeSegment(props.status)}`
  if (props.commentId) return `${root}/${encodeSegment(props.commentId)}`
  return root
}

function commentAction(actionName: string, displayName: string, kind: 'api' | 'domain', method: string, variant: 'list' | 'comment' | 'status' | 'reply' | 'batch') {
  return createAction({
    name: actionName,
    displayName,
    description: `${displayName} for a SwaggerHub ${kind}`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      name: Property.ShortText({ displayName: kind === 'api' ? 'API Name' : 'Domain Name', required: true }),
      version: Property.ShortText({ displayName: 'Version', required: true }),
      commentId: Property.ShortText({ displayName: 'Comment ID', required: ['comment', 'status'].includes(variant) && method !== 'POST' || variant === 'reply' }),
      replyId: Property.ShortText({ displayName: 'Reply ID', required: variant === 'reply' && ['PATCH', 'DELETE'].includes(method) }),
      status: Property.StaticDropdown({
        displayName: 'Status',
        required: variant === 'status',
        options: {
          options: [
            { label: 'Open', value: 'OPEN' },
            { label: 'Resolved', value: 'RESOLVED' },
          ],
        },
      }),
      body: Property.Json({ displayName: 'Body', required: !['GET', 'DELETE'].includes(method) }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; name: string; version: string; commentId?: string; replyId?: string; status?: string; body?: RequestBody }
      const path = variant === 'batch'
        ? `${pathBase(kind, props.owner, props.name, props.version)}/comments/batch`
        : variant === 'reply' && method === 'POST'
          ? `${pathBase(kind, props.owner, props.name, props.version)}/comments/${encodeSegment(props.commentId || '')}/replies`
          : commentPath(kind, props)
      return swaggerhubRequest(getAuth(context.auth), path, method, props.body)
    },
  })
}

const listApiCommentsAction = commentAction('list_api_comments', 'List API Comments', 'api', 'GET', 'list')
const addApiCommentAction = commentAction('add_api_comment', 'Add API Comment', 'api', 'POST', 'list')
const updateApiCommentAction = commentAction('update_api_comment', 'Update API Comment', 'api', 'PATCH', 'comment')
const deleteApiCommentAction = commentAction('delete_api_comment', 'Delete API Comment', 'api', 'DELETE', 'comment')
const setApiCommentStatusAction = commentAction('set_api_comment_status', 'Set API Comment Status', 'api', 'PUT', 'status')
const addApiCommentReplyAction = commentAction('add_api_comment_reply', 'Add API Comment Reply', 'api', 'POST', 'reply')
const batchUpdateApiCommentsAction = commentAction('batch_update_api_comments', 'Batch Update API Comments', 'api', 'POST', 'batch')
const listDomainCommentsAction = commentAction('list_domain_comments', 'List Domain Comments', 'domain', 'GET', 'list')
const addDomainCommentAction = commentAction('add_domain_comment', 'Add Domain Comment', 'domain', 'POST', 'list')
const updateDomainCommentAction = commentAction('update_domain_comment', 'Update Domain Comment', 'domain', 'PATCH', 'comment')
const deleteDomainCommentAction = commentAction('delete_domain_comment', 'Delete Domain Comment', 'domain', 'DELETE', 'comment')
const setDomainCommentStatusAction = commentAction('set_domain_comment_status', 'Set Domain Comment Status', 'domain', 'PUT', 'status')
const addDomainCommentReplyAction = commentAction('add_domain_comment_reply', 'Add Domain Comment Reply', 'domain', 'POST', 'reply')
const batchUpdateDomainCommentsAction = commentAction('batch_update_domain_comments', 'Batch Update Domain Comments', 'domain', 'POST', 'batch')

const listIntegrationsAction = createAction({
  name: 'list_integrations',
  displayName: 'List Integrations',
  description: 'List integrations configured for an API version',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    api: Property.ShortText({ displayName: 'API Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { owner, api, version } = context.propsValue as unknown as { owner: string; api: string; version: string }
    return swaggerhubRequest(getAuth(context.auth), `${pathBase('api', owner, api, version)}/integrations`)
  },
})

function integrationAction(name: string, displayName: string, method: string, needsId: boolean) {
  return createAction({
    name,
    displayName,
    description: `${displayName} for a SwaggerHub API version`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Owner', required: true }),
      api: Property.ShortText({ displayName: 'API Name', required: true }),
      version: Property.ShortText({ displayName: 'Version', required: true }),
      integrationId: Property.ShortText({ displayName: 'Integration ID', required: needsId }),
      body: Property.Json({ displayName: 'Body', required: !['GET', 'DELETE', 'POST_EXECUTE'].includes(method) }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; api: string; version: string; integrationId?: string; body?: RequestBody }
      const actualMethod = method === 'POST_EXECUTE' ? 'POST' : method
      const path = `${pathBase('api', props.owner, props.api, props.version)}/integrations${props.integrationId ? `/${encodeSegment(props.integrationId)}` : ''}${method === 'POST_EXECUTE' ? '/execute' : ''}`
      return swaggerhubRequest(getAuth(context.auth), path, actualMethod, props.body)
    },
  })
}

const createIntegrationAction = integrationAction('create_integration', 'Create Integration', 'POST', false)
const getIntegrationAction = integrationAction('get_integration', 'Get Integration', 'GET', true)
const updateIntegrationAction = integrationAction('update_integration', 'Update Integration', 'PUT', true)
const patchIntegrationAction = integrationAction('patch_integration', 'Patch Integration', 'PATCH', true)
const deleteIntegrationAction = integrationAction('delete_integration', 'Delete Integration', 'DELETE', true)
const executeIntegrationAction = integrationAction('execute_integration', 'Execute Integration', 'POST_EXECUTE', true)

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects for an organization',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Organization Owner', required: true }),
  },
  async run(context) {
    const { owner } = context.propsValue as unknown as { owner: string }
    return swaggerhubRequest(getAuth(context.auth), `/projects/${encodeSegment(owner)}`)
  },
})

function projectAction(name: string, displayName: string, method: string, needsId: boolean, addSpec = false) {
  return createAction({
    name,
    displayName,
    description: `${displayName} in SwaggerHub`,
    requireAuth: true,
    props: {
      owner: Property.ShortText({ displayName: 'Organization Owner', required: true }),
      projectId: Property.ShortText({ displayName: 'Project ID', required: needsId }),
      specType: Property.StaticDropdown({
        displayName: 'Spec Type',
        required: addSpec,
        options: {
          options: [
            { label: 'API', value: 'apis' },
            { label: 'Domain', value: 'domains' },
          ],
        },
      }),
      name: Property.ShortText({ displayName: 'API or Domain Name', required: addSpec }),
      body: Property.Json({ displayName: 'Body', required: ['POST', 'PUT'].includes(method) && !addSpec }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { owner: string; projectId?: string; specType?: string; name?: string; body?: RequestBody }
      const root = `/projects/${encodeSegment(props.owner)}${props.projectId ? `/${encodeSegment(props.projectId)}` : ''}`
      const path = addSpec ? `${root}/${encodeSegment(props.specType || '')}/${encodeSegment(props.name || '')}` : root
      return swaggerhubRequest(getAuth(context.auth), path, method, props.body)
    },
  })
}

const createProjectAction = projectAction('create_project', 'Create Project', 'POST', false)
const getProjectAction = projectAction('get_project', 'Get Project', 'GET', true)
const updateProjectAction = projectAction('update_project', 'Update Project', 'PUT', true)
const deleteProjectAction = projectAction('delete_project', 'Delete Project', 'DELETE', true)
const addSpecToProjectAction = projectAction('add_spec_to_project', 'Add Spec To Project', 'PUT', true, true)

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call any SwaggerHub Registry API endpoint with the connected API key',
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
    path: Property.ShortText({ displayName: 'Path', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: Record<string, unknown>; body?: RequestBody }
    return swaggerhubRequest(getAuth(context.auth), props.path, props.method || 'GET', props.body, objectValue(props.queryParams))
  },
})

async function pollSpecs(context: any) {
  const props = context.propsValue as { kind?: SpecKind; query?: string; page?: number; limit?: number; state?: string }
  const kind = props.kind || 'api'
  const path = kind === 'domain' ? '/domains' : kind === 'all' ? '/specs' : '/apis'
  const data = await swaggerhubRequest(getAuth(context.auth), path, 'GET', undefined, {
    query: props.query,
    page: props.page || 0,
    limit: props.limit || 25,
    state: props.state,
  })
  const records = specRecords(data)
  const previous = objectValue(await context.store.get('specState')) ?? {}
  const nextState: Record<string, string> = { ...previous as Record<string, string> }
  const changed: Record<string, unknown>[] = []
  for (const [index, spec] of records.entries()) {
    const id = specId(spec, String(index))
    const timestamp = specTimestamp(spec)
    const priorTimestamp = previous[id]
    nextState[id] = timestamp
    if (!hasValue(priorTimestamp) || priorTimestamp !== timestamp) {
      changed.push({
        ...spec,
        _change_type: hasValue(priorTimestamp) ? 'updated' : 'created',
        _dedupe_key: `swaggerhub:${id}:${timestamp || 'unknown'}`,
      })
    }
  }
  await context.store.put('specState', nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

function webhookBody(context: any): Record<string, unknown> {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function webhookDedupeKey(body: Record<string, unknown>) {
  const event = body.event ?? body.action ?? body.trigger ?? body.type ?? 'swaggerhub.webhook'
  const owner = body.owner ?? body.apiOwner ?? body.organization
  const name = body.api ?? body.apiName ?? body.name
  const version = body.version ?? body.apiVersion
  const timestamp = body.timestamp ?? body.time ?? body.createdAt ?? body.executedAt
  return `${event}:${owner ?? ''}:${name ?? body.id ?? ''}:${version ?? ''}:${timestamp ?? ''}`
}

const specChangedTrigger = createTrigger({
  name: 'spec_changed',
  displayName: 'Spec Changed',
  description: 'Poll SwaggerHub APIs, domains, or specs and emit new or modified metadata after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    kind: Property.StaticDropdown({
      displayName: 'Kind',
      required: false,
      defaultValue: 'api',
      options: {
        options: [
          { label: 'API', value: 'api' },
          { label: 'Domain', value: 'domain' },
          { label: 'All Specs', value: 'all' },
        ],
      },
    }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'ALL',
      options: {
        options: [
          { label: 'All', value: 'ALL' },
          { label: 'Published', value: 'PUBLISHED' },
          { label: 'Unpublished', value: 'UNPUBLISHED' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  sampleData: {
    name: 'Sample API',
    properties: [{ type: 'X-Modified', value: '2026-04-03T12:55:09Z' }],
    _change_type: 'updated',
    _dedupe_key: 'swaggerhub:swagger-hub/registry-api/1.3.0:2026-04-03T12:55:09Z',
  },
  async onEnable(context) {
    await context.store.put('specState', {})
  },
  async onDisable(context) {
    await context.store.delete('specState')
  },
  async run(context) {
    return pollSpecs(context)
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive manually configured SwaggerHub webhook integration events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: false }),
    api: Property.ShortText({ displayName: 'API Name', required: false }),
    version: Property.ShortText({ displayName: 'Version', required: false }),
  },
  sampleData: {
    event: 'API_PUBLISHED',
    owner: 'swagger-hub',
    api: 'registry-api',
    version: '1.3.0',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { owner?: string; api?: string; version?: string }
    const body = webhookBody(context)
    if (props.owner && String(body.owner ?? body.apiOwner ?? '') !== props.owner) return []
    if (props.api && String(body.api ?? body.apiName ?? body.name ?? '') !== props.api) return []
    if (props.version && String(body.version ?? body.apiVersion ?? '') !== props.version) return []
    return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
  },
})

export const swaggerhub = createPiece({
  displayName: 'SwaggerHub',
  description: 'Search, import, export, govern, and automate SwaggerHub APIs, domains, projects, comments, integrations, and webhooks',
  logoUrl: 'https://cdn.activepieces.com/pieces/swaggerhub.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: swaggerhubAuth,
  actions: [
    searchSpecsAction,
    searchApisAction,
    searchDomainsAction,
    listOwnerApisAction,
    listOwnerDomainsAction,
    listApiVersionsAction,
    listDomainVersionsAction,
    getApiDefinitionAction,
    getDomainDefinitionAction,
    saveApiDefinitionAction,
    saveDomainDefinitionAction,
    deleteApiAction,
    deleteApiVersionAction,
    cloneApiVersionAction,
    forkApiVersionAction,
    deleteDomainAction,
    deleteDomainVersionAction,
    cloneDomainVersionAction,
    forkDomainVersionAction,
    getApiDefaultVersionAction,
    setApiDefaultVersionAction,
    getApiLifecycleAction,
    setApiLifecycleAction,
    getApiVisibilityAction,
    setApiVisibilityAction,
    getDomainDefaultVersionAction,
    setDomainDefaultVersionAction,
    getDomainLifecycleAction,
    setDomainLifecycleAction,
    getDomainVisibilityAction,
    setDomainVisibilityAction,
    getStandardizationErrorsAction,
    listApiCommentsAction,
    addApiCommentAction,
    updateApiCommentAction,
    deleteApiCommentAction,
    setApiCommentStatusAction,
    addApiCommentReplyAction,
    batchUpdateApiCommentsAction,
    listDomainCommentsAction,
    addDomainCommentAction,
    updateDomainCommentAction,
    deleteDomainCommentAction,
    setDomainCommentStatusAction,
    addDomainCommentReplyAction,
    batchUpdateDomainCommentsAction,
    listIntegrationsAction,
    createIntegrationAction,
    getIntegrationAction,
    updateIntegrationAction,
    patchIntegrationAction,
    deleteIntegrationAction,
    executeIntegrationAction,
    listProjectsAction,
    createProjectAction,
    getProjectAction,
    updateProjectAction,
    deleteProjectAction,
    addSpecToProjectAction,
    customApiCallAction,
  ],
  triggers: [
    specChangedTrigger,
    webhookEventReceivedTrigger,
  ],
})
