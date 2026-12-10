import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type AtlassianAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type Store = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const API_HOST = 'api.atlassian.com'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'DELETE'])

const atlassianAuth = PieceAuth.OAuth2({
  displayName: 'Atlassian OAuth2',
  required: true,
  authUrl: 'https://auth.atlassian.com/authorize',
  tokenUrl: 'https://auth.atlassian.com/oauth/token',
  scope: [
    'read:me',
    'read:jira-work',
    'write:jira-work',
    'read:jira-user',
    'manage:jira-webhook',
    'read:page:confluence',
    'write:page:confluence',
    'read:space:confluence',
    'read:comment:confluence',
    'write:comment:confluence',
    'read:attachment:confluence',
    'write:attachment:confluence',
    'search:confluence',
  ],
})

function atlassianToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as AtlassianAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Atlassian OAuth access token is missing.')
  return token
}

function tokenFromContext(context: { auth: unknown }): string {
  return atlassianToken(context.auth)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function cleanBody(body: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(body)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(url: URL, query?: JsonObject): URL {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) url.searchParams.set(key, value.map(item => String(item)).join(','))
    else url.searchParams.set(key, String(value))
  }
  return url
}

function jiraBase(cloudId: string): string {
  return `https://${API_HOST}/ex/jira/${encodeSegment(cloudId)}/rest/api/3`
}

function confluenceBase(cloudId: string, version: 'v1' | 'v2' = 'v2'): string {
  return version === 'v1'
    ? `https://${API_HOST}/ex/confluence/${encodeSegment(cloudId)}/wiki/rest/api`
    : `https://${API_HOST}/ex/confluence/${encodeSegment(cloudId)}/wiki/api/v2`
}

function apiUrl(baseUrl: string, path: string, query?: JsonObject): URL {
  const url = new URL(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`)
  return appendQuery(url, query)
}

function guardedAtlassianUrl(url: string): URL {
  const parsed = new URL(url)
  if (parsed.hostname !== API_HOST) throw new Error('Atlassian custom calls must target api.atlassian.com.')
  if (!parsed.pathname.startsWith('/oauth/') && !parsed.pathname.startsWith('/ex/jira/') && !parsed.pathname.startsWith('/ex/confluence/')) {
    throw new Error('Atlassian custom calls must target OAuth accessible resources, Jira Cloud, or Confluence Cloud paths.')
  }
  return parsed
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

function retryAfterMs(response: Response, attempt: number): number {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 5000)
    const dateMs = Date.parse(retryAfter)
    if (Number.isFinite(dateMs)) return Math.min(Math.max(dateMs - Date.now(), 0), 5000)
  }
  return Math.min(500 * (2 ** attempt), 5000)
}

async function wait(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function atlassianRequest(
  token: string,
  url: URL,
  method = 'GET',
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  const normalizedMethod = method.toUpperCase()
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(normalizedMethod)
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const isBlob = typeof Blob !== 'undefined' && body instanceof Blob
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url.toString(), {
      method: normalizedMethod,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(hasBody && !isForm && !isBlob ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(hasBody ? { body: isForm || isBlob || typeof body === 'string' ? body as BodyInit : JSON.stringify(body) } : {}),
    })
    const data = await readResponse(response)
    if (response.ok) return data
    if (attempt < 2 && IDEMPOTENT_METHODS.has(normalizedMethod) && [429, 503, 504].includes(response.status)) {
      await wait(retryAfterMs(response, attempt))
      continue
    }
    throw new Error(`Atlassian API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  throw new Error('Atlassian API request failed after retries.')
}

function adfDocFromText(text: string): JsonObject {
  const paragraphs = text.split(/\n{2,}/).map(paragraph => paragraph.trim()).filter(Boolean)
  return {
    type: 'doc',
    version: 1,
    content: (paragraphs.length ? paragraphs : ['']).map(paragraph => ({
      type: 'paragraph',
      content: paragraph ? [{ type: 'text', text: paragraph }] : [],
    })),
  }
}

function jiraRichText(value: unknown, mode?: string): unknown {
  if (!hasValue(value)) return undefined
  if (mode === 'adf_json') return typeof value === 'string' ? JSON.parse(value) : value
  return adfDocFromText(String(value))
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function markdownLineToStorage(line: string): string {
  if (line.startsWith('### ')) return `<h3>${escapeHtml(line.slice(4))}</h3>`
  if (line.startsWith('## ')) return `<h2>${escapeHtml(line.slice(3))}</h2>`
  if (line.startsWith('# ')) return `<h1>${escapeHtml(line.slice(2))}</h1>`
  return `<p>${escapeHtml(line)}</p>`
}

function confluenceStorage(value: string, mode?: string): string {
  if (mode === 'storage') return value
  const lines = value.split(/\n+/).map(line => line.trim()).filter(Boolean)
  return (lines.length ? lines : ['']).map(markdownLineToStorage).join('')
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (objectValue(value)) return value as JsonObject
  try {
    return JSON.parse(String(value)) as JsonObject
  } catch {
    throw new Error(`${fieldName} must be valid JSON.`)
  }
}

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function headerValue(headers: unknown, key: string): string | undefined {
  const values = objectValue(headers)
  if (!values) return undefined
  const target = key.toLowerCase()
  for (const [header, value] of Object.entries(values)) {
    if (header.toLowerCase() === target) return String(value)
  }
  return undefined
}

function sharedSecretMatches(context: any, secret?: string): boolean {
  if (!secret) return true
  const body = webhookBody(context)
  const query = objectValue(context.payload?.queryParams) ?? objectValue(context.payload?.query) ?? {}
  return headerValue(context.payload?.headers, 'x-weavz-secret') === secret
    || body.secret === secret
    || query.secret === secret
}

function itemMarker(item: JsonObject): string {
  const fields = objectValue(item.fields)
  const version = objectValue(item.version)
  return String(fields?.updated ?? item.updated ?? item.updatedAt ?? item.lastModifiedDateTime ?? version?.number ?? item.version ?? JSON.stringify(item))
}

function itemId(item: JsonObject): string {
  return String(item.id ?? item.key ?? objectValue(item.content)?.id ?? item.pageId ?? JSON.stringify(item).slice(0, 120))
}

async function pollChangedItems(store: Store, key: string, items: JsonObject[], prefix: string): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(key)) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const id = itemId(item)
    const marker = itemMarker(item)
    next[id] = marker
    if (previous[id] !== undefined && previous[id] !== marker) {
      changed.push({ ...item, _dedupe_key: `${prefix}:${id}:${marker}` })
    }
  }
  await store.put(key, next)
  return changed
}

function resultArray(response: unknown, keys: string[] = ['values', 'results', 'issues']): JsonObject[] {
  if (Array.isArray(response)) return response.filter((item): item is JsonObject => Boolean(objectValue(item)))
  const data = objectValue(response)
  if (!data) return []
  for (const key of keys) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter((item): item is JsonObject => Boolean(objectValue(item)))
  }
  return []
}

const cloudIdProp = Property.ShortText({ displayName: 'Cloud ID', description: 'Use Jira List Sites to resolve the Atlassian cloud ID.', required: true })

const adfModeProp = Property.StaticDropdown({
  displayName: 'Text Mode',
  required: false,
  defaultValue: 'plain_text',
  options: { options: [
    { label: 'Plain Text', value: 'plain_text' },
    { label: 'Markdown', value: 'markdown' },
    { label: 'ADF JSON', value: 'adf_json' },
  ] },
})

const storageModeProp = Property.StaticDropdown({
  displayName: 'Body Mode',
  required: false,
  defaultValue: 'storage',
  options: { options: [
    { label: 'Confluence Storage', value: 'storage' },
    { label: 'Plain Text', value: 'plain_text' },
    { label: 'Markdown', value: 'markdown' },
  ] },
})

const jiraListSitesAction = createAction({
  name: 'jira_list_sites',
  displayName: 'Jira List Sites',
  description: 'List Atlassian sites accessible to the OAuth token and their cloud IDs.',
  requireAuth: true,
  props: {},
  async run(context) {
    return atlassianRequest(tokenFromContext(context), new URL(`https://${API_HOST}/oauth/token/accessible-resources`))
  },
})

function jiraGetAction(name: string, displayName: string, description: string, props: Record<string, unknown>, path: (props: JsonObject) => string, query?: (props: JsonObject) => JsonObject) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { cloudId: cloudIdProp, ...props },
    async run(context) {
      const values = context.propsValue as unknown as JsonObject
      return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(values.cloudId)), path(values), query?.(values)))
    },
  })
}

const jiraListProjectsAction = jiraGetAction(
  'jira_list_projects',
  'Jira List Projects',
  'List Jira projects.',
  {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  () => '/project/search',
  props => cleanBody({ query: props.query, maxResults: props.maxResults ?? 50 }),
)

const jiraGetProjectAction = jiraGetAction(
  'jira_get_project',
  'Jira Get Project',
  'Get a Jira project by ID or key.',
  { projectIdOrKey: Property.ShortText({ displayName: 'Project ID or Key', required: true }) },
  props => `/project/${encodeSegment(String(props.projectIdOrKey))}`,
)

const jiraListIssueTypesAction = jiraGetAction(
  'jira_list_issue_types',
  'Jira List Issue Types',
  'List issue types, optionally for one project.',
  { projectId: Property.ShortText({ displayName: 'Project ID', required: false }) },
  props => props.projectId ? `/issuetype/project?projectId=${encodeSegment(String(props.projectId))}` : '/issuetype',
)

const jiraGetCreateMetadataAction = jiraGetAction(
  'jira_get_create_metadata',
  'Jira Get Create Metadata',
  'Get Jira create metadata for projects and issue types.',
  {
    projectIds: Property.ShortText({ displayName: 'Project IDs', description: 'Comma-separated project IDs.', required: false }),
    issueTypeIds: Property.ShortText({ displayName: 'Issue Type IDs', description: 'Comma-separated issue type IDs.', required: false }),
  },
  () => '/issue/createmeta',
  props => cleanBody({ projectIds: props.projectIds, issuetypeIds: props.issueTypeIds, expand: 'projects.issuetypes.fields' }),
)

const jiraSearchIssuesAction = createAction({
  name: 'jira_search_issues_jql',
  displayName: 'Jira Search Issues JQL',
  description: 'Search Jira issues with JQL.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    jql: Property.LongText({ displayName: 'JQL', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields.', required: false, defaultValue: 'summary,status,assignee,updated' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextPageToken: Property.ShortText({ displayName: 'Next Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/search/jql'), 'POST', cleanBody({
      jql: props.jql,
      fields: typeof props.fields === 'string' ? props.fields.split(',').map(field => field.trim()).filter(Boolean) : undefined,
      maxResults: props.maxResults ?? 50,
      nextPageToken: props.nextPageToken,
    }))
  },
})

const jiraGetIssueAction = jiraGetAction(
  'jira_get_issue',
  'Jira Get Issue',
  'Get a Jira issue by key or ID.',
  {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    expand: Property.ShortText({ displayName: 'Expand', required: false }),
  },
  props => `/issue/${encodeSegment(String(props.issueIdOrKey))}`,
  props => cleanBody({ fields: props.fields, expand: props.expand }),
)

const jiraCreateIssueAction = createAction({
  name: 'jira_create_issue',
  displayName: 'Jira Create Issue',
  description: 'Create a Jira issue with ADF, Markdown, or plain text description input.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    projectIdOrKey: Property.ShortText({ displayName: 'Project ID or Key', required: true }),
    issueTypeIdOrName: Property.ShortText({ displayName: 'Issue Type ID or Name', required: true }),
    summary: Property.ShortText({ displayName: 'Summary', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    descriptionMode: adfModeProp,
    fields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const fields = cleanBody({
      project: String(props.projectIdOrKey).match(/^\d+$/) ? { id: props.projectIdOrKey } : { key: props.projectIdOrKey },
      issuetype: String(props.issueTypeIdOrName).match(/^\d+$/) ? { id: props.issueTypeIdOrName } : { name: props.issueTypeIdOrName },
      summary: props.summary,
      description: jiraRichText(props.description, String(props.descriptionMode ?? 'plain_text')),
      ...objectValue(props.fields),
    })
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/issue'), 'POST', { fields })
  },
})

const jiraUpdateIssueAction = createAction({
  name: 'jira_update_issue',
  displayName: 'Jira Update Issue',
  description: 'Update Jira issue fields.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    summary: Property.ShortText({ displayName: 'Summary', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    descriptionMode: adfModeProp,
    fields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const fields = cleanBody({
      summary: props.summary,
      description: jiraRichText(props.description, String(props.descriptionMode ?? 'plain_text')),
      ...objectValue(props.fields),
    })
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), `/issue/${encodeSegment(String(props.issueIdOrKey))}`), 'PUT', { fields })
  },
})

const jiraListTransitionsAction = jiraGetAction(
  'jira_list_transitions',
  'Jira List Transitions',
  'List available transitions for a Jira issue.',
  { issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }) },
  props => `/issue/${encodeSegment(String(props.issueIdOrKey))}/transitions`,
)

const jiraTransitionIssueAction = createAction({
  name: 'jira_transition_issue',
  displayName: 'Jira Transition Issue',
  description: 'Transition a Jira issue.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    transitionId: Property.ShortText({ displayName: 'Transition ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), `/issue/${encodeSegment(String(props.issueIdOrKey))}/transitions`), 'POST', cleanBody({
      transition: { id: props.transitionId },
      fields: props.fields,
    }))
  },
})

const jiraAssignIssueAction = createAction({
  name: 'jira_assign_issue',
  displayName: 'Jira Assign Issue',
  description: 'Assign a Jira issue to an account ID.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), `/issue/${encodeSegment(String(props.issueIdOrKey))}/assignee`), 'PUT', { accountId: props.accountId })
  },
})

const jiraListCommentsAction = jiraGetAction(
  'jira_list_comments',
  'Jira List Comments',
  'List Jira issue comments.',
  {
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  props => `/issue/${encodeSegment(String(props.issueIdOrKey))}/comment`,
  props => cleanBody({ maxResults: props.maxResults ?? 50 }),
)

const jiraAddCommentAction = createAction({
  name: 'jira_add_comment',
  displayName: 'Jira Add Comment',
  description: 'Add a Jira issue comment.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    body: Property.LongText({ displayName: 'Comment', required: true }),
    bodyMode: adfModeProp,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), `/issue/${encodeSegment(String(props.issueIdOrKey))}/comment`), 'POST', {
      body: jiraRichText(props.body, String(props.bodyMode ?? 'plain_text')),
    })
  },
})

const jiraUpdateCommentAction = createAction({
  name: 'jira_update_comment',
  displayName: 'Jira Update Comment',
  description: 'Update a Jira issue comment.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    body: Property.LongText({ displayName: 'Comment', required: true }),
    bodyMode: adfModeProp,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), `/issue/${encodeSegment(String(props.issueIdOrKey))}/comment/${encodeSegment(String(props.commentId))}`), 'PUT', {
      body: jiraRichText(props.body, String(props.bodyMode ?? 'plain_text')),
    })
  },
})

const jiraAddAttachmentAction = createAction({
  name: 'jira_add_attachment',
  displayName: 'Jira Add Attachment',
  description: 'Upload an attachment to a Jira issue.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    file: Property.File({ displayName: 'File', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cloudId: string; issueIdOrKey: string; file: unknown }
    const resolved = await resolveFileInput(props.file)
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType || 'application/octet-stream' }), resolved.filename || 'upload')
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(props.cloudId), `/issue/${encodeSegment(props.issueIdOrKey)}/attachments`), 'POST', form, {
      'X-Atlassian-Token': 'no-check',
    })
  },
})

const jiraGetAttachmentAction = jiraGetAction(
  'jira_get_attachment',
  'Jira Get Attachment',
  'Get Jira attachment metadata.',
  { attachmentId: Property.ShortText({ displayName: 'Attachment ID', required: true }) },
  props => `/attachment/${encodeSegment(String(props.attachmentId))}`,
)

const jiraLinkIssuesAction = createAction({
  name: 'jira_link_issues',
  displayName: 'Jira Link Issues',
  description: 'Create a Jira issue link.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    typeName: Property.ShortText({ displayName: 'Link Type Name', required: true, defaultValue: 'Relates' }),
    inwardIssueKey: Property.ShortText({ displayName: 'Inward Issue Key', required: true }),
    outwardIssueKey: Property.ShortText({ displayName: 'Outward Issue Key', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/issueLink'), 'POST', cleanBody({
      type: { name: props.typeName },
      inwardIssue: { key: props.inwardIssueKey },
      outwardIssue: { key: props.outwardIssueKey },
      comment: props.comment ? { body: jiraRichText(props.comment, 'plain_text') } : undefined,
    }))
  },
})

const jiraAddWatcherAction = createAction({
  name: 'jira_add_watcher',
  displayName: 'Jira Add Watcher',
  description: 'Add a watcher to a Jira issue.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    issueIdOrKey: Property.ShortText({ displayName: 'Issue ID or Key', required: true }),
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), `/issue/${encodeSegment(String(props.issueIdOrKey))}/watchers`), 'POST', String(props.accountId))
  },
})

const jiraFindUserAction = jiraGetAction(
  'jira_find_user',
  'Jira Find User',
  'Find Jira users by query.',
  {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
  },
  () => '/user/search',
  props => cleanBody({ query: props.query, maxResults: props.maxResults ?? 20 }),
)

const jiraCreateWebhookAction = createAction({
  name: 'jira_create_webhook',
  displayName: 'Jira Create Webhook',
  description: 'Create a Jira dynamic webhook registration.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', required: false, defaultValue: ['jira:issue_created', 'jira:issue_updated'] }),
    jqlFilter: Property.LongText({ displayName: 'JQL Filter', required: false, defaultValue: 'project IS NOT EMPTY' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/webhook'), 'POST', {
      url: props.url,
      webhooks: [{ events: props.events || ['jira:issue_created', 'jira:issue_updated'], jqlFilter: props.jqlFilter || 'project IS NOT EMPTY' }],
    })
  },
})

const jiraRefreshWebhooksAction = createAction({
  name: 'jira_refresh_webhooks',
  displayName: 'Jira Refresh Webhooks',
  description: 'Refresh Jira dynamic webhook registrations.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    webhookIds: Property.Array({ displayName: 'Webhook IDs', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/webhook/refresh'), 'PUT', { webhookIds: props.webhookIds })
  },
})

const jiraDeleteWebhooksAction = createAction({
  name: 'jira_delete_webhooks',
  displayName: 'Jira Delete Webhooks',
  description: 'Delete Jira dynamic webhook registrations.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    webhookIds: Property.Array({ displayName: 'Webhook IDs', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/webhook'), 'DELETE', { webhookIds: props.webhookIds })
  },
})

function confluenceGetAction(name: string, displayName: string, description: string, props: Record<string, unknown>, path: (props: JsonObject) => string, query?: (props: JsonObject) => JsonObject, version: 'v1' | 'v2' = 'v2') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { cloudId: cloudIdProp, ...props },
    async run(context) {
      const values = context.propsValue as unknown as JsonObject
      return atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(String(values.cloudId), version), path(values), query?.(values)))
    },
  })
}

const confluenceListSpacesAction = confluenceGetAction(
  'confluence_list_spaces',
  'Confluence List Spaces',
  'List Confluence spaces.',
  {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  () => '/spaces',
  props => cleanBody({ limit: props.limit ?? 50, cursor: props.cursor }),
)

const confluenceListPagesAction = confluenceGetAction(
  'confluence_list_pages',
  'Confluence List Pages',
  'List pages in a Confluence space.',
  {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    bodyFormat: Property.StaticDropdown({
      displayName: 'Body Format',
      required: false,
      defaultValue: 'storage',
      options: { options: [
        { label: 'Storage', value: 'storage' },
        { label: 'Atlas Doc Format', value: 'atlas_doc_format' },
        { label: 'View', value: 'view' },
      ] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  () => '/pages',
  props => cleanBody({ spaceId: props.spaceId, title: props.title, 'body-format': props.bodyFormat ?? 'storage', limit: props.limit ?? 50, cursor: props.cursor }),
)

const confluenceGetPageAction = confluenceGetAction(
  'confluence_get_page',
  'Confluence Get Page',
  'Get a Confluence page by ID.',
  {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    bodyFormat: Property.StaticDropdown({
      displayName: 'Body Format',
      required: false,
      defaultValue: 'storage',
      options: { options: [
        { label: 'Storage', value: 'storage' },
        { label: 'Atlas Doc Format', value: 'atlas_doc_format' },
        { label: 'View', value: 'view' },
      ] },
    }),
  },
  props => `/pages/${encodeSegment(String(props.pageId))}`,
  props => cleanBody({ 'body-format': props.bodyFormat ?? 'storage' }),
)

const confluenceSearchCqlAction = confluenceGetAction(
  'confluence_search_cql',
  'Confluence Search CQL',
  'Search Confluence with CQL.',
  {
    cql: Property.LongText({ displayName: 'CQL', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    expand: Property.ShortText({ displayName: 'Expand', required: false, defaultValue: 'body.storage,version' }),
  },
  () => '/content/search',
  props => cleanBody({ cql: props.cql, limit: props.limit ?? 25, expand: props.expand }),
  'v1',
)

const confluenceCreatePageAction = createAction({
  name: 'confluence_create_page',
  displayName: 'Confluence Create Page',
  description: 'Create a Confluence page.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    bodyMode: storageModeProp,
    parentPageId: Property.ShortText({ displayName: 'Parent Page ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(String(props.cloudId)), '/pages'), 'POST', cleanBody({
      spaceId: props.spaceId,
      status: 'current',
      title: props.title,
      parentId: props.parentPageId,
      body: { representation: 'storage', value: confluenceStorage(String(props.body), String(props.bodyMode ?? 'storage')) },
    }))
  },
})

const confluenceUpdatePageAction = createAction({
  name: 'confluence_update_page',
  displayName: 'Confluence Update Page',
  description: 'Update a Confluence page.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    bodyMode: storageModeProp,
    versionNumber: Property.Number({ displayName: 'Current Version Number', description: 'If omitted, the action first reads the current page.', required: false }),
    versionMessage: Property.ShortText({ displayName: 'Version Message', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const token = tokenFromContext(context)
    let current: JsonObject | undefined
    if (!props.versionNumber || !props.title || !props.body) {
      current = objectValue(await atlassianRequest(token, apiUrl(confluenceBase(String(props.cloudId)), `/pages/${encodeSegment(String(props.pageId))}`, { 'body-format': 'storage' })))
    }
    const currentBody = objectValue(objectValue(current?.body)?.storage)?.value
    return atlassianRequest(token, apiUrl(confluenceBase(String(props.cloudId)), `/pages/${encodeSegment(String(props.pageId))}`), 'PUT', {
      id: props.pageId,
      status: 'current',
      title: props.title ?? current?.title,
      version: cleanBody({ number: Number(props.versionNumber ?? objectValue(current?.version)?.number ?? 1) + 1, message: props.versionMessage }),
      body: {
        representation: 'storage',
        value: hasValue(props.body) ? confluenceStorage(String(props.body), String(props.bodyMode ?? 'storage')) : String(currentBody ?? ''),
      },
    })
  },
})

const confluenceUpsertPageByTitleAction = createAction({
  name: 'confluence_upsert_page_by_title',
  displayName: 'Confluence Upsert Page By Title',
  description: 'Create or update a Confluence page by space and title.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    bodyMode: storageModeProp,
    parentPageId: Property.ShortText({ displayName: 'Parent Page ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const token = tokenFromContext(context)
    const search = objectValue(await atlassianRequest(token, apiUrl(confluenceBase(String(props.cloudId)), '/pages', {
      spaceId: props.spaceId,
      title: props.title,
      limit: 1,
      'body-format': 'storage',
    })))
    const page = resultArray(search, ['results'])[0]
    if (!page) return confluenceCreatePageAction.run(context as any)
    return confluenceUpdatePageAction.run({
      ...context,
      propsValue: {
        ...props,
        pageId: page.id,
        versionNumber: objectValue(page.version)?.number,
      },
    } as any)
  },
})

const confluenceAppendPageSectionAction = createAction({
  name: 'confluence_append_page_section',
  displayName: 'Confluence Append Page Section',
  description: 'Append content to the end of a Confluence page.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    section: Property.LongText({ displayName: 'Section Body', required: true }),
    sectionMode: storageModeProp,
    versionMessage: Property.ShortText({ displayName: 'Version Message', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const token = tokenFromContext(context)
    const current = objectValue(await atlassianRequest(token, apiUrl(confluenceBase(String(props.cloudId)), `/pages/${encodeSegment(String(props.pageId))}`, { 'body-format': 'storage' })))
    const body = String(objectValue(objectValue(current?.body)?.storage)?.value ?? '')
    return confluenceUpdatePageAction.run({
      ...context,
      propsValue: {
        cloudId: props.cloudId,
        pageId: props.pageId,
        title: current?.title,
        body: `${body}${confluenceStorage(String(props.section), String(props.sectionMode ?? 'storage'))}`,
        bodyMode: 'storage',
        versionNumber: objectValue(current?.version)?.number,
        versionMessage: props.versionMessage,
      },
    } as any)
  },
})

const confluenceListCommentsAction = confluenceGetAction(
  'confluence_list_comments',
  'Confluence List Comments',
  'List Confluence footer comments for a page.',
  {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  props => `/pages/${encodeSegment(String(props.pageId))}/footer-comments`,
  props => cleanBody({ limit: props.limit ?? 50 }),
)

const confluenceAddFooterCommentAction = createAction({
  name: 'confluence_add_footer_comment',
  displayName: 'Confluence Add Footer Comment',
  description: 'Add a footer comment to a Confluence page.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    body: Property.LongText({ displayName: 'Comment', required: true }),
    bodyMode: storageModeProp,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(String(props.cloudId)), '/footer-comments'), 'POST', {
      pageId: props.pageId,
      body: { representation: 'storage', value: confluenceStorage(String(props.body), String(props.bodyMode ?? 'storage')) },
    })
  },
})

const confluenceUpdateCommentAction = createAction({
  name: 'confluence_update_comment',
  displayName: 'Confluence Update Comment',
  description: 'Update a Confluence footer comment.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    body: Property.LongText({ displayName: 'Comment', required: true }),
    bodyMode: storageModeProp,
    versionNumber: Property.Number({ displayName: 'Current Version Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(String(props.cloudId)), `/footer-comments/${encodeSegment(String(props.commentId))}`), 'PUT', {
      id: props.commentId,
      version: { number: Number(props.versionNumber) + 1 },
      body: { representation: 'storage', value: confluenceStorage(String(props.body), String(props.bodyMode ?? 'storage')) },
    })
  },
})

const confluenceListAttachmentsAction = confluenceGetAction(
  'confluence_list_attachments',
  'Confluence List Attachments',
  'List Confluence page attachments.',
  {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  props => `/pages/${encodeSegment(String(props.pageId))}/attachments`,
  props => cleanBody({ limit: props.limit ?? 50 }),
)

const confluenceUploadAttachmentAction = createAction({
  name: 'confluence_upload_attachment',
  displayName: 'Confluence Upload Attachment',
  description: 'Upload an attachment to a Confluence page.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    file: Property.File({ displayName: 'File', required: true }),
    comment: Property.ShortText({ displayName: 'Comment', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { cloudId: string; pageId: string; file: unknown; comment?: string }
    const resolved = await resolveFileInput(props.file)
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType || 'application/octet-stream' }), resolved.filename || 'upload')
    if (props.comment) form.append('comment', props.comment)
    return atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(props.cloudId, 'v1'), `/content/${encodeSegment(props.pageId)}/child/attachment`), 'POST', form, {
      'X-Atlassian-Token': 'no-check',
    })
  },
})

const confluenceDownloadAttachmentAction = confluenceGetAction(
  'confluence_download_attachment',
  'Confluence Download Attachment',
  'Get Confluence attachment metadata and download links.',
  { attachmentId: Property.ShortText({ displayName: 'Attachment ID', required: true }) },
  props => `/attachments/${encodeSegment(String(props.attachmentId))}`,
)

const confluenceGetChildrenAction = confluenceGetAction(
  'confluence_get_children',
  'Confluence Get Children',
  'List direct child pages for a Confluence page.',
  {
    pageId: Property.ShortText({ displayName: 'Page ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  props => `/pages/${encodeSegment(String(props.pageId))}/children`,
  props => cleanBody({ limit: props.limit ?? 50 }),
)

const confluenceGetAncestorsAction = confluenceGetAction(
  'confluence_get_ancestors',
  'Confluence Get Ancestors',
  'List ancestors for a Confluence page.',
  { pageId: Property.ShortText({ displayName: 'Page ID', required: true }) },
  props => `/pages/${encodeSegment(String(props.pageId))}/ancestors`,
)

const confluenceAddLabelAction = createAction({
  name: 'confluence_add_label',
  displayName: 'Confluence Add Label',
  description: 'Add a label to Confluence content.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    contentId: Property.ShortText({ displayName: 'Content ID', required: true }),
    label: Property.ShortText({ displayName: 'Label', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(String(props.cloudId), 'v1'), `/content/${encodeSegment(String(props.contentId))}/label`), 'POST', [
      { prefix: 'global', name: props.label },
    ])
  },
})

const getNextPageAction = createAction({
  name: 'get_next_page',
  displayName: 'Get Next Page',
  description: 'Fetch an Atlassian next-page URL from Jira or Confluence.',
  requireAuth: true,
  props: {
    nextUrl: Property.ShortText({ displayName: 'Next URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { nextUrl: string }
    return atlassianRequest(tokenFromContext(context), guardedAtlassianUrl(props.nextUrl))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom Atlassian API call.',
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    product: Property.StaticDropdown({
      displayName: 'Product',
      required: true,
      defaultValue: 'jira',
      options: { options: [
        { label: 'Jira REST v3', value: 'jira' },
        { label: 'Confluence REST v2', value: 'confluence_v2' },
        { label: 'Confluence REST v1', value: 'confluence_v1' },
        { label: 'Absolute api.atlassian.com URL', value: 'absolute' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path or Absolute URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported Atlassian HTTP method: ${method}`)
    const queryParams = objectValue(props.queryParams)
    const url = props.product === 'absolute'
      ? appendQuery(guardedAtlassianUrl(String(props.path)), queryParams)
      : apiUrl(
        props.product === 'confluence_v1'
          ? confluenceBase(String(props.cloudId), 'v1')
          : props.product === 'confluence_v2'
            ? confluenceBase(String(props.cloudId), 'v2')
            : jiraBase(String(props.cloudId)),
        String(props.path),
        queryParams,
      )
    try {
      return await atlassianRequest(tokenFromContext(context), url, method, props.body)
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function webhookDedupe(body: JsonObject): string {
  const issue = objectValue(body.issue)
  const page = objectValue(body.page) ?? objectValue(body.content)
  return `atlassian:${body.webhookEvent ?? body.eventType ?? body.event ?? 'event'}:${issue?.key ?? page?.id ?? body.timestamp ?? 'unknown'}:${body.timestamp ?? objectValue(issue?.fields)?.updated ?? objectValue(page?.version)?.number ?? ''}`
}

const jiraIssueWebhookTrigger = createTrigger({
  name: 'jira_issue_webhook',
  displayName: 'Jira Issue Webhook',
  description: 'Register and receive Jira issue webhooks with JQL filtering.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    events: Property.StaticMultiSelectDropdown({
      displayName: 'Events',
      required: false,
      defaultValue: ['jira:issue_created', 'jira:issue_updated'],
      options: { options: [
        { label: 'Issue Created', value: 'jira:issue_created' },
        { label: 'Issue Updated', value: 'jira:issue_updated' },
        { label: 'Issue Deleted', value: 'jira:issue_deleted' },
        { label: 'Comment Created', value: 'comment_created' },
        { label: 'Comment Updated', value: 'comment_updated' },
        { label: 'Comment Deleted', value: 'comment_deleted' },
      ] },
    }),
    jqlFilter: Property.LongText({ displayName: 'JQL Filter', required: false, defaultValue: 'project IS NOT EMPTY' }),
    sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
    requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
  },
  sampleData: { webhookEvent: 'jira:issue_updated', issue: { key: 'PROJ-1', fields: { updated: '2026-06-08T10:00:00.000+0000' } } },
  async onEnable(context) {
    const props = context.propsValue as unknown as { cloudId: string; events?: string[]; jqlFilter?: string }
    const response = objectValue(await atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(props.cloudId), '/webhook'), 'POST', {
      url: context.webhookUrl,
      webhooks: [{ events: props.events?.length ? props.events : ['jira:issue_created', 'jira:issue_updated'], jqlFilter: props.jqlFilter || 'project IS NOT EMPTY' }],
    }))
    const ids = resultArray(response, ['webhookRegistrationResult'])
      .map(item => item.createdWebhookId ?? item.webhookId ?? item.id)
      .filter(hasValue)
    await context.store.put('jiraWebhookIds', ids)
  },
  async onDisable(context) {
    const props = context.propsValue as unknown as { cloudId: string }
    const ids = await context.store.get('jiraWebhookIds') as unknown[]
    if (Array.isArray(ids) && ids.length) {
      await atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(props.cloudId), '/webhook'), 'DELETE', { webhookIds: ids })
    }
    await context.store.delete('jiraWebhookIds')
  },
  async run(context) {
    const props = context.propsValue as { events?: string[]; sharedSecret?: string; requireSharedSecret?: boolean }
    if (props.requireSharedSecret && !sharedSecretMatches(context, props.sharedSecret)) return []
    const body = webhookBody(context)
    if (props.events?.length && !props.events.includes(String(body.webhookEvent ?? body.eventType ?? body.event))) return []
    return [{ ...body, _dedupe_key: webhookDedupe(body), _shared_secret_verified: Boolean(props.sharedSecret && sharedSecretMatches(context, props.sharedSecret)) }]
  },
})

const jiraIssuesChangedTrigger = createTrigger({
  name: 'jira_issues_changed',
  displayName: 'Jira Issues Changed',
  description: 'Poll Jira issues after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    jql: Property.LongText({ displayName: 'JQL', required: false, defaultValue: 'updated >= -1d ORDER BY updated DESC' }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  sampleData: { key: 'PROJ-1', fields: { updated: '2026-06-08T10:00:00.000+0000' } },
  async onEnable(context) {
    await context.store.delete('jiraIssues')
  },
  async onDisable(context) {
    await context.store.delete('jiraIssues')
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const response = await atlassianRequest(tokenFromContext(context), apiUrl(jiraBase(String(props.cloudId)), '/search/jql'), 'POST', {
      jql: props.jql || 'updated >= -1d ORDER BY updated DESC',
      fields: ['summary', 'status', 'updated'],
      maxResults: props.maxResults ?? 50,
    })
    return pollChangedItems(context.store, 'jiraIssues', resultArray(response, ['issues']), 'jira:issue')
  },
})

const confluencePagesChangedTrigger = createTrigger({
  name: 'confluence_pages_changed',
  displayName: 'Confluence Pages Changed',
  description: 'Poll Confluence pages by CQL after an initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    cloudId: cloudIdProp,
    cql: Property.LongText({ displayName: 'CQL', required: false, defaultValue: 'type=page order by lastmodified desc' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: '123', title: 'Roadmap', version: { number: 2 } },
  async onEnable(context) {
    await context.store.delete('confluencePages')
  },
  async onDisable(context) {
    await context.store.delete('confluencePages')
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const response = await atlassianRequest(tokenFromContext(context), apiUrl(confluenceBase(String(props.cloudId), 'v1'), '/content/search', {
      cql: props.cql || 'type=page order by lastmodified desc',
      limit: props.limit ?? 50,
      expand: 'version',
    }))
    return pollChangedItems(context.store, 'confluencePages', resultArray(response, ['results']), 'confluence:page')
  },
})

export const atlassian = createPiece({
  displayName: 'Atlassian',
  description: 'Aggregate Atlassian Cloud actions for Jira, Confluence, and Rovo-adjacent workflows using official REST APIs',
  logoUrl: 'https://cdn.activepieces.com/pieces/atlassian.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: atlassianAuth,
  actions: [
    jiraListSitesAction,
    jiraListProjectsAction,
    jiraGetProjectAction,
    jiraListIssueTypesAction,
    jiraGetCreateMetadataAction,
    jiraSearchIssuesAction,
    jiraGetIssueAction,
    jiraCreateIssueAction,
    jiraUpdateIssueAction,
    jiraListTransitionsAction,
    jiraTransitionIssueAction,
    jiraAssignIssueAction,
    jiraListCommentsAction,
    jiraAddCommentAction,
    jiraUpdateCommentAction,
    jiraAddAttachmentAction,
    jiraGetAttachmentAction,
    jiraLinkIssuesAction,
    jiraAddWatcherAction,
    jiraFindUserAction,
    jiraCreateWebhookAction,
    jiraRefreshWebhooksAction,
    jiraDeleteWebhooksAction,
    confluenceListSpacesAction,
    confluenceListPagesAction,
    confluenceGetPageAction,
    confluenceSearchCqlAction,
    confluenceCreatePageAction,
    confluenceUpdatePageAction,
    confluenceUpsertPageByTitleAction,
    confluenceAppendPageSectionAction,
    confluenceListCommentsAction,
    confluenceAddFooterCommentAction,
    confluenceUpdateCommentAction,
    confluenceListAttachmentsAction,
    confluenceUploadAttachmentAction,
    confluenceDownloadAttachmentAction,
    confluenceGetChildrenAction,
    confluenceGetAncestorsAction,
    confluenceAddLabelAction,
    getNextPageAction,
    customApiCallAction,
  ],
  triggers: [
    jiraIssueWebhookTrigger,
    jiraIssuesChangedTrigger,
    confluencePagesChangedTrigger,
  ],
})
