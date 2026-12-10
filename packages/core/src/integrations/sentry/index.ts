import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://sentry.io/api/0'
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

type JsonObject = Record<string, unknown>
type SentryConnection = { token: string; baseUrl: string }

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function sentryToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object') {
    const value = auth as Record<string, unknown>
    const props = isRecord(value.props) ? value.props : {}
    for (const key of ['token', 'apiKey', 'accessToken', 'access_token', 'secret_text'] as const) {
      if (typeof props[key] === 'string') return props[key]
      if (typeof value[key] === 'string') return value[key]
    }
    if (typeof value.secret_text === 'string') return value.secret_text
    if (typeof value.access_token === 'string') return value.access_token
  }
  throw new Error('Sentry auth token is missing')
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return BASE_URL
  const trimmed = value.trim().replace(/\/+$/, '')
  try {
    const url = new URL(trimmed)
    if (url.pathname === '' || url.pathname === '/') return `${url.origin}/api/0`
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    throw new Error('Sentry API base URL must be a valid URL.')
  }
}

function sentryConnection(auth: unknown): SentryConnection {
  const baseValue = isRecord(auth)
    ? (isRecord(auth.props) ? auth.props.apiBaseUrl : undefined) ?? auth.apiBaseUrl ?? auth.baseUrl
    : undefined
  return {
    token: sentryToken(auth),
    baseUrl: normalizeBaseUrl(baseValue),
  }
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  const query = params.toString()
  if (!query) return path
  return `${path}${path.includes('?') ? '&' : '?'}${query}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function retryDelayMs(response: Response, attempt: number): number {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000)
    const date = Date.parse(retryAfter)
    if (!Number.isNaN(date)) return Math.max(0, Math.min(date - Date.now(), 10_000))
  }
  return 250 * (attempt + 1)
}

async function sentryFetch(
  auth: unknown,
  path: string,
  method = 'GET',
  body?: JsonObject | FormData,
  queryParams?: JsonObject,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  const connection = sentryConnection(auth)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${connection.token}`,
    ...extraHeaders,
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    if (body instanceof FormData) {
      requestBody = body
    } else {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
      requestBody = JSON.stringify(body)
    }
  }
  const url = `${connection.baseUrl}${appendQuery(path, queryParams)}`
  const maxAttempts = IDEMPOTENT_METHODS.has(method.toUpperCase()) ? 3 : 1
  let lastResponse: Response | undefined
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const response = await fetch(url, {
      method,
      headers,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
    })
    if (![429, 503, 504].includes(response.status) || attempt === maxAttempts - 1) return response
    lastResponse = response
    await sleep(retryDelayMs(response, attempt))
  }
  return lastResponse as Response
}

async function sentryRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject | FormData, queryParams?: JsonObject) {
  const response = await sentryFetch(auth, path, method, body, queryParams)
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Sentry API error (${response.status}): ${text}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function cleanBody(value: JsonObject, allowedKeys: readonly string[]): JsonObject {
  const body: JsonObject = {}
  for (const key of allowedKeys) {
    const item = value[key]
    if (hasValue(item)) body[key] = item
  }
  return body
}

function contentDispositionFilename(value: string | null): string | undefined {
  if (!value) return undefined
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(value)
  if (utf8Match?.[1]) return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''))
  const match = /filename=([^;]+)/i.exec(value)
  return match?.[1]?.trim().replace(/^"|"$/g, '') || undefined
}

function fileNameExtension(fileName: string | undefined): string | undefined {
  const clean = String(fileName ?? '').split('?')[0]?.split('#')[0]?.split('/').pop() ?? ''
  return clean.includes('.') ? clean.split('.').pop()?.toLowerCase() : undefined
}

function mimeFromExtension(extension: string | undefined, fallback = 'application/octet-stream'): string {
  const clean = String(extension ?? '').replace(/^\./, '').toLowerCase()
  const types: Record<string, string> = {
    js: 'application/javascript',
    map: 'application/json',
    json: 'application/json',
    txt: 'text/plain',
    html: 'text/html',
    css: 'text/css',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    wasm: 'application/wasm',
    zip: 'application/zip',
  }
  return types[clean] ?? fallback
}

function bytesFromBase64(value: string): Uint8Array {
  const payload = value.startsWith('data:') ? value.slice(value.indexOf(',') + 1) : value
  const binary = atob(payload.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function fetchFileUrl(url: URL): Promise<{ bytes: Uint8Array; filename: string; mimeType: string }> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to fetch Sentry release file upload URL (${response.status}): ${await response.text()}`)
  }
  const filename = contentDispositionFilename(response.headers.get('content-disposition')) ||
    decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '') ||
    'release-file'
  const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() || mimeFromExtension(fileNameExtension(filename))
  return { bytes: new Uint8Array(await response.arrayBuffer()), filename, mimeType }
}

async function resolveUploadFile(file: unknown, defaultFilename = 'release-file'): Promise<{ bytes: Uint8Array; filename: string; mimeType: string }> {
  if (file instanceof Blob) {
    const filename = typeof (file as unknown as { name?: unknown }).name === 'string'
      ? (file as unknown as { name: string }).name
      : defaultFilename
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      filename,
      mimeType: file.type || mimeFromExtension(fileNameExtension(filename)),
    }
  }
  if (file instanceof ArrayBuffer) {
    return { bytes: new Uint8Array(file), filename: defaultFilename, mimeType: mimeFromExtension(fileNameExtension(defaultFilename)) }
  }
  if (ArrayBuffer.isView(file)) {
    const view = file as ArrayBufferView
    return {
      bytes: new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
      filename: defaultFilename,
      mimeType: mimeFromExtension(fileNameExtension(defaultFilename)),
    }
  }
  if (typeof file === 'string') {
    const value = file.trim()
    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:') return fetchFileUrl(url)
    } catch {
      // Treat non-URL strings as base64 payloads.
    }
    return { bytes: bytesFromBase64(value), filename: defaultFilename, mimeType: mimeFromExtension(fileNameExtension(defaultFilename)) }
  }
  if (isRecord(file)) {
    const filename = typeof file.filename === 'string' ? file.filename : defaultFilename
    const mimeType = typeof file.mimeType === 'string'
      ? file.mimeType
      : typeof file.contentType === 'string'
        ? file.contentType
        : mimeFromExtension(fileNameExtension(filename))
    if (typeof file.base64 === 'string') return { bytes: bytesFromBase64(file.base64), filename, mimeType }
    if (file.data !== undefined) return { ...(await resolveUploadFile(file.data, filename)), filename, mimeType }
    if (file.content !== undefined) return { ...(await resolveUploadFile(file.content, filename)), filename, mimeType }
    if (typeof file.url === 'string') {
      const fetched = await fetchFileUrl(new URL(file.url))
      return { ...fetched, filename, mimeType }
    }
  }
  throw new Error('File data is required.')
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

const sentryAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Create a Sentry user or organization auth token with the scopes required by the actions you enable. For regional or self-hosted Sentry, set the API base URL to https://<host>/api/0.',
  props: {
    token: PieceAuth.SecretText({
      displayName: 'Auth Token',
      description: 'Sentry bearer token.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional. Defaults to https://sentry.io/api/0. Use a regional or self-hosted API base when needed.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await sentryRequest(auth, '/organizations/')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Sentry credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function issueTimestamp(issue: Record<string, unknown>): Date {
  const value = issue.lastSeen || issue.firstSeen || issue.dateCreated || issue.last_seen || issue.first_seen
  return typeof value === 'string' ? new Date(value) : new Date(0)
}

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Sentry organizations accessible to the authenticated token',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as unknown as { cursor?: string }
    return sentryRequest(context.auth, '/organizations/', 'GET', undefined, { cursor })
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List all projects accessible to the authenticated user',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
  },
  async run(context) {
    const { organization } = context.propsValue as unknown as { organization: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/projects/`)
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List teams in a Sentry organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { organization, cursor } = context.propsValue as unknown as { organization: string; cursor?: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/teams/`, 'GET', undefined, { cursor })
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List issues for a project',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'date',
      options: {
        options: [
          { label: 'Date', value: 'date' },
          { label: 'New', value: 'new' },
          { label: 'Priority', value: 'priority' },
          { label: 'Frequency', value: 'freq' },
          { label: 'User Count', value: 'user' },
        ],
      },
    }),
  },
  async run(context) {
    const { organization, project, query, cursor, sort } = context.propsValue as unknown as {
      organization: string; project: string; query?: string; cursor?: string; sort?: string
    }
    return sentryRequest(context.auth, `/projects/${encodeSegment(organization)}/${encodeSegment(project)}/issues/`, 'GET', undefined, {
      query,
      cursor,
      sort: sort || 'date',
    })
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get details of a specific issue',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
  },
  async run(context) {
    const { organization, issueId } = context.propsValue as unknown as { organization: string; issueId: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/issues/${encodeSegment(issueId)}/`)
  },
})

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update status, assignment, priority, bookmark, subscription, or inbox state for a Sentry issue',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Resolved', value: 'resolved' },
          { label: 'Unresolved', value: 'unresolved' },
          { label: 'Ignored', value: 'ignored' },
          { label: 'Resolved in Next Release', value: 'resolvedInNextRelease' },
          { label: 'Muted', value: 'muted' },
        ],
      },
    }),
    substatus: Property.StaticDropdown({
      displayName: 'Substatus',
      required: false,
      options: {
        options: [
          { label: 'New', value: 'new' },
          { label: 'Ongoing', value: 'ongoing' },
          { label: 'Regressed', value: 'regressed' },
          { label: 'Escalating', value: 'escalating' },
          { label: 'Archived Until Escalating', value: 'archived_until_escalating' },
          { label: 'Archived Until Condition Met', value: 'archived_until_condition_met' },
          { label: 'Archived Forever', value: 'archived_forever' },
        ],
      },
    }),
    assignedTo: Property.ShortText({
      displayName: 'Assigned To',
      description: 'User/team value accepted by Sentry, such as user ID, email, username, or team:<team_id>',
      required: false,
    }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: {
        options: [
          { label: 'Low', value: 'low' },
          { label: 'Medium', value: 'medium' },
          { label: 'High', value: 'high' },
        ],
      },
    }),
    inbox: Property.Checkbox({ displayName: 'Mark Reviewed', description: 'Mark the issue as reviewed by the requestor', required: false }),
    hasSeen: Property.Checkbox({ displayName: 'Mark Seen', required: false }),
    isBookmarked: Property.Checkbox({ displayName: 'Bookmarked', required: false }),
    isSubscribed: Property.Checkbox({ displayName: 'Subscribed', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      organization: string
      issueId: string
      status?: string
      substatus?: string
      assignedTo?: string
      priority?: string
      inbox?: boolean
      hasSeen?: boolean
      isBookmarked?: boolean
      isSubscribed?: boolean
    }
    const body: Record<string, unknown> = {}
    for (const key of ['status', 'substatus', 'assignedTo', 'priority', 'inbox', 'hasSeen', 'isBookmarked', 'isSubscribed'] as const) {
      if (props[key] !== undefined && props[key] !== '') body[key] = props[key]
    }
    if (Object.keys(body).length === 0) throw new Error('At least one issue update field is required')
    return sentryRequest(
      context.auth,
      `/organizations/${encodeSegment(props.organization)}/issues/${encodeSegment(props.issueId)}/`,
      'PUT',
      body,
    )
  },
})

const resolveIssueAction = createAction({
  name: 'resolve_issue',
  displayName: 'Resolve Issue',
  description: 'Mark an issue as resolved',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
  },
  async run(context) {
    const { organization, issueId } = context.propsValue as unknown as { organization: string; issueId: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/issues/${encodeSegment(issueId)}/`, 'PUT', { status: 'resolved' })
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events for an issue',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { organization, issueId, cursor } = context.propsValue as unknown as { organization: string; issueId: string; cursor?: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/issues/${encodeSegment(issueId)}/events/`, 'GET', undefined, { cursor })
  },
})

const listReleasesAction = createAction({
  name: 'list_releases',
  displayName: 'List Releases',
  description: 'List releases in a Sentry organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', description: 'Optional project filter', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { organization, project, cursor } = context.propsValue as unknown as { organization: string; project?: string; cursor?: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/releases/`, 'GET', undefined, {
      project,
      cursor,
    })
  },
})

const createReleaseAction = createAction({
  name: 'create_release',
  displayName: 'Create Release',
  description: 'Create a Sentry release for one or more projects',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
    projects: Property.Array({ displayName: 'Project Slugs', description: 'Project slugs to associate with the release', required: false }),
    refs: Property.Json({
      displayName: 'Refs',
      description: 'Optional release refs array, e.g. [{ "repository": "owner/repo", "commit": "sha" }]',
      required: false,
    }),
  },
  async run(context) {
    const { organization, version, projects, refs } = context.propsValue as unknown as {
      organization: string; version: string; projects?: string[]; refs?: unknown
    }
    const body: Record<string, unknown> = { version }
    if (projects?.length) body.projects = projects
    if (refs !== undefined) body.refs = refs
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/releases/`, 'POST', body)
  },
})

const createDeployAction = createAction({
  name: 'create_deploy',
  displayName: 'Create Deploy',
  description: 'Create a deploy record for a Sentry release',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Release Version', required: true }),
    environment: Property.ShortText({ displayName: 'Environment', required: true }),
    name: Property.ShortText({ displayName: 'Deploy Name', required: false }),
    url: Property.ShortText({ displayName: 'Deploy URL', required: false }),
  },
  async run(context) {
    const { organization, version, environment, name, url } = context.propsValue as unknown as {
      organization: string; version: string; environment: string; name?: string; url?: string
    }
    const body: Record<string, unknown> = { environment }
    if (name) body.name = name
    if (url) body.url = url
    return sentryRequest(
      context.auth,
      `/organizations/${encodeSegment(organization)}/releases/${encodeSegment(version)}/deploys/`,
      'POST',
      body,
    )
  },
})

const listDeploysAction = createAction({
  name: 'list_deploys',
  displayName: 'List Deploys',
  description: 'List deploy records for a Sentry release',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Release Version', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { organization, version, cursor } = context.propsValue as unknown as { organization: string; version: string; cursor?: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/releases/${encodeSegment(version)}/deploys/`, 'GET', undefined, { cursor })
  },
})

const listReleaseFilesAction = createAction({
  name: 'list_release_files',
  displayName: 'List Release Files',
  description: 'List uploaded files for an organization release',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Release Version', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { organization, version, cursor } = context.propsValue as unknown as { organization: string; version: string; cursor?: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/releases/${encodeSegment(version)}/files/`, 'GET', undefined, { cursor })
  },
})

const getReleaseFileAction = createAction({
  name: 'get_release_file',
  displayName: 'Get Release File',
  description: 'Retrieve metadata for an uploaded organization release file',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Release Version', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { organization, version, fileId } = context.propsValue as unknown as { organization: string; version: string; fileId: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/releases/${encodeSegment(version)}/files/${encodeSegment(fileId)}/`)
  },
})

const uploadReleaseFileAction = createAction({
  name: 'upload_release_file',
  displayName: 'Upload Release File',
  description: 'Upload a source map, JavaScript bundle, or other file to an organization release using Sentry multipart upload',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Release Version', required: true }),
    file: Property.File({ displayName: 'File', description: 'File URL, base64 payload, or inline file object to upload', required: true }),
    name: Property.ShortText({ displayName: 'Release File Name', description: 'Optional absolute path or URI Sentry should reference for this file', required: false }),
    dist: Property.ShortText({ displayName: 'Dist', description: 'Optional release distribution name', required: false }),
    headers: Property.Array({ displayName: 'Headers', description: 'Optional header strings in key:value format, such as Content-Type:application/javascript', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      organization: string
      version: string
      file: unknown
      name?: string
      dist?: string
      headers?: string[]
    }
    const upload = await resolveUploadFile(props.file, props.name?.split('/').filter(Boolean).pop() || 'release-file')
    const form = new FormData()
    form.append('file', new Blob([upload.bytes], { type: upload.mimeType }), upload.filename)
    form.append('name', props.name || upload.filename)
    if (props.dist) form.append('dist', props.dist)
    for (const header of props.headers ?? []) {
      if (hasValue(header)) form.append('header', String(header))
    }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(props.organization)}/releases/${encodeSegment(props.version)}/files/`, 'POST', form)
  },
})

const deleteReleaseFileAction = createAction({
  name: 'delete_release_file',
  displayName: 'Delete Release File',
  description: 'Delete an uploaded organization release file',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    version: Property.ShortText({ displayName: 'Release Version', required: true }),
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { organization, version, fileId } = context.propsValue as unknown as { organization: string; version: string; fileId: string }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(organization)}/releases/${encodeSegment(version)}/files/${encodeSegment(fileId)}/`, 'DELETE')
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Retrieve detailed event data for a Sentry project event',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    environments: Property.Array({ displayName: 'Environments', description: 'Optional environment filters', required: false }),
  },
  async run(context) {
    const { organization, project, eventId, environments } = context.propsValue as unknown as {
      organization: string
      project: string
      eventId: string
      environments?: string[]
    }
    return sentryRequest(context.auth, `/projects/${encodeSegment(organization)}/${encodeSegment(project)}/events/${encodeSegment(eventId)}/`, 'GET', undefined, {
      environment: environments,
    })
  },
})

const listEventAttachmentsAction = createAction({
  name: 'list_event_attachments',
  displayName: 'List Event Attachments',
  description: 'List attachments uploaded for a Sentry event',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    query: Property.ShortText({ displayName: 'Query', description: 'Filter by attachment name or kind, such as is:screenshot', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a prior response', required: false }),
  },
  async run(context) {
    const { organization, project, eventId, query, cursor } = context.propsValue as unknown as {
      organization: string
      project: string
      eventId: string
      query?: string
      cursor?: string
    }
    return sentryRequest(context.auth, `/projects/${encodeSegment(organization)}/${encodeSegment(project)}/events/${encodeSegment(eventId)}/attachments/`, 'GET', undefined, { query, cursor })
  },
})

const getEventAttachmentAction = createAction({
  name: 'get_event_attachment',
  displayName: 'Get Event Attachment',
  description: 'Retrieve metadata for a single Sentry event attachment',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    attachmentId: Property.ShortText({ displayName: 'Attachment ID', required: true }),
  },
  async run(context) {
    const { organization, project, eventId, attachmentId } = context.propsValue as unknown as {
      organization: string
      project: string
      eventId: string
      attachmentId: string
    }
    return sentryRequest(context.auth, `/projects/${encodeSegment(organization)}/${encodeSegment(project)}/events/${encodeSegment(eventId)}/attachments/${encodeSegment(attachmentId)}/`)
  },
})

const downloadEventAttachmentAction = createAction({
  name: 'download_event_attachment',
  displayName: 'Download Event Attachment',
  description: 'Download the binary content for a Sentry event attachment into Weavz file storage',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', required: true }),
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    attachmentId: Property.ShortText({ displayName: 'Attachment ID', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', description: 'Optional output file name override', required: false }),
  },
  async run(context) {
    const { organization, project, eventId, attachmentId, fileName } = context.propsValue as unknown as {
      organization: string
      project: string
      eventId: string
      attachmentId: string
      fileName?: string
    }
    const response = await sentryFetch(
      context.auth,
      `/projects/${encodeSegment(organization)}/${encodeSegment(project)}/events/${encodeSegment(eventId)}/attachments/${encodeSegment(attachmentId)}/`,
      'GET',
      undefined,
      { download: '1' },
      { Accept: '*/*' },
    )
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      throw new Error(`Sentry attachment download failed (${response.status}): ${new TextDecoder().decode(bytes)}`)
    }
    const outputName = fileName || contentDispositionFilename(response.headers.get('content-disposition')) || `${attachmentId}.bin`
    const file = await context.files.write(fileWriteInput(context, outputName, bytes))
    return {
      file,
      fileName: outputName,
      contentType: response.headers.get('content-type'),
      contentLength: response.headers.get('content-length'),
    }
  },
})

const bulkUpdateIssuesAction = createAction({
  name: 'bulk_update_issues',
  displayName: 'Bulk Update Issues',
  description: 'Bulk mutate issue status, assignment, priority, inbox, subscription, bookmark, merge, discard, or visibility for organization issues',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    issueIds: Property.Array({ displayName: 'Issue IDs', description: 'Optional issue IDs. Required for non-status updates.', required: false }),
    projectIds: Property.Array({ displayName: 'Project IDs', description: 'Optional Sentry numeric project IDs. Use -1 for all available projects.', required: false }),
    environments: Property.Array({ displayName: 'Environments', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    viewId: Property.ShortText({ displayName: 'View ID', required: false }),
    filterStatus: Property.StaticDropdown({
      displayName: 'Filter Status',
      required: false,
      options: {
        options: [
          { label: 'Resolved', value: 'resolved' },
          { label: 'Unresolved', value: 'unresolved' },
          { label: 'Ignored', value: 'ignored' },
          { label: 'Reprocessing', value: 'reprocessing' },
        ],
      },
    }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: {
        options: [
          { label: 'Date', value: 'date' },
          { label: 'Frequency', value: 'freq' },
          { label: 'Inbox', value: 'inbox' },
          { label: 'New', value: 'new' },
          { label: 'Recommended', value: 'recommended' },
          { label: 'Trends', value: 'trends' },
          { label: 'User Count', value: 'user' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum issues to affect. Sentry caps this at 100 for organization bulk operations.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'New Status',
      required: false,
      options: {
        options: [
          { label: 'Resolved', value: 'resolved' },
          { label: 'Unresolved', value: 'unresolved' },
          { label: 'Ignored', value: 'ignored' },
          { label: 'Resolved in Next Release', value: 'resolvedInNextRelease' },
          { label: 'Muted', value: 'muted' },
        ],
      },
    }),
    statusDetails: Property.Json({ displayName: 'Status Details', description: 'Optional Sentry statusDetails object', required: false }),
    substatus: Property.StaticDropdown({
      displayName: 'Substatus',
      required: false,
      options: {
        options: [
          { label: 'New', value: 'new' },
          { label: 'Ongoing', value: 'ongoing' },
          { label: 'Regressed', value: 'regressed' },
          { label: 'Escalating', value: 'escalating' },
          { label: 'Archived Until Escalating', value: 'archived_until_escalating' },
          { label: 'Archived Until Condition Met', value: 'archived_until_condition_met' },
          { label: 'Archived Forever', value: 'archived_forever' },
        ],
      },
    }),
    assignedTo: Property.ShortText({ displayName: 'Assigned To', description: 'User, email, username, or team:<team_id>', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: {
        options: [
          { label: 'Low', value: 'low' },
          { label: 'Medium', value: 'medium' },
          { label: 'High', value: 'high' },
        ],
      },
    }),
    inbox: Property.Checkbox({ displayName: 'Mark Reviewed', required: false }),
    hasSeen: Property.Checkbox({ displayName: 'Mark Seen', required: false }),
    isBookmarked: Property.Checkbox({ displayName: 'Bookmarked', required: false }),
    isPublic: Property.Checkbox({ displayName: 'Public', required: false }),
    isSubscribed: Property.Checkbox({ displayName: 'Subscribed', required: false }),
    merge: Property.Checkbox({ displayName: 'Merge Issues', required: false }),
    discard: Property.Checkbox({ displayName: 'Discard Issues', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { organization: string }
    const body = cleanBody(props, [
      'inbox',
      'status',
      'statusDetails',
      'substatus',
      'hasSeen',
      'isBookmarked',
      'isPublic',
      'isSubscribed',
      'merge',
      'discard',
      'assignedTo',
      'priority',
    ])
    if (Object.keys(body).length === 0) throw new Error('At least one issue mutation field is required')
    return sentryRequest(context.auth, `/organizations/${encodeSegment(props.organization)}/issues/`, 'PUT', body, {
      environment: props.environments,
      project: props.projectIds,
      id: props.issueIds,
      query: props.query,
      viewId: props.viewId,
      sort: props.sort,
      status: props.filterStatus,
      limit: props.limit,
    })
  },
})

const bulkDeleteIssuesAction = createAction({
  name: 'bulk_delete_issues',
  displayName: 'Bulk Delete Issues',
  description: 'Permanently remove Sentry issues by ID or by organization issue search filters',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    issueIds: Property.Array({ displayName: 'Issue IDs', description: 'Issue IDs to delete. If omitted, deleteAllMatching must be enabled.', required: false }),
    projectIds: Property.Array({ displayName: 'Project IDs', description: 'Optional Sentry numeric project IDs. Use -1 for all available projects.', required: false }),
    environments: Property.Array({ displayName: 'Environments', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    viewId: Property.ShortText({ displayName: 'View ID', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: {
        options: [
          { label: 'Date', value: 'date' },
          { label: 'Frequency', value: 'freq' },
          { label: 'Inbox', value: 'inbox' },
          { label: 'New', value: 'new' },
          { label: 'Recommended', value: 'recommended' },
          { label: 'Trends', value: 'trends' },
          { label: 'User Count', value: 'user' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum issues to affect. Sentry caps this at 100 for organization bulk operations.', required: false }),
    deleteAllMatching: Property.Checkbox({ displayName: 'Delete All Matching Filters', description: 'Required when Issue IDs are omitted.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { organization: string; issueIds?: unknown[]; deleteAllMatching?: boolean }
    if ((!props.issueIds || props.issueIds.length === 0) && !props.deleteAllMatching) {
      throw new Error('Provide issue IDs or enable Delete All Matching Filters.')
    }
    return sentryRequest(context.auth, `/organizations/${encodeSegment(props.organization)}/issues/`, 'DELETE', undefined, {
      environment: props.environments,
      project: props.projectIds,
      id: props.issueIds,
      query: props.query,
      viewId: props.viewId,
      sort: props.sort,
      limit: props.limit,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Sentry API',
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
    path: Property.ShortText({ displayName: 'Path', description: 'API path under /api/0, e.g. /organizations/acme/projects/', required: true }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, queryParams, body } = context.propsValue as unknown as {
      method: string; path: string; queryParams?: Record<string, unknown>; body?: Record<string, unknown>
    }
    return sentryRequest(context.auth, path, method, body ?? undefined, queryParams)
  },
})

const newOrUpdatedIssueTrigger = createTrigger({
  name: 'new_or_updated_issue',
  displayName: 'New or Updated Issue',
  description: 'Polls a Sentry project for issues first seen or last seen since the previous poll',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    project: Property.ShortText({ displayName: 'Project Slug', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', description: 'Optional Sentry issue search query', required: false }),
  },
  sampleData: {
    id: '1234567890',
    shortId: 'MYAPP-123',
    title: 'TypeError: Cannot read properties of undefined',
    status: 'unresolved',
    level: 'error',
    firstSeen: '2026-06-01T12:00:00Z',
    lastSeen: '2026-06-01T12:05:00Z',
    _dedupe_key: '1234567890:2026-06-01T12:05:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { organization, project, query } = context.propsValue as unknown as { organization: string; project: string; query?: string }
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const cutoff = lastPoll ? new Date(lastPoll) : new Date(0)
    const now = new Date().toISOString()
    const result = await sentryRequest(
      context.auth,
      `/projects/${encodeSegment(organization)}/${encodeSegment(project)}/issues/`,
      'GET',
      undefined,
      { query, sort: 'date', limit: 100 },
    ) as Array<Record<string, unknown>>
    await context.store.put('lastPoll', now)
    return result
      .filter((issue) => issueTimestamp(issue) > cutoff)
      .map((issue) => ({
        ...issue,
        _dedupe_key: `${issue.id ?? issue.shortId ?? 'issue'}:${issue.lastSeen ?? issue.firstSeen ?? now}`,
      }))
  },
})

const webhookInstructions = `## Setup Instructions

1. In Sentry, open Settings -> Developer Settings.
2. Create or edit an internal/public integration.
3. Set the webhook URL to the value below.
4. Enable the issue, error, or alert events you want Sentry to send.
5. For alert events, add the integration as an action in the relevant issue or metric alert rule.

Webhook URL: \`{{webhookUrl}}\`
`

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receives any Sentry integration-platform webhook payload',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
  },
  sampleData: {
    action: 'created',
    resource: 'issue',
    data: {
      issue: {
        id: '1234567890',
        title: 'TypeError: Cannot read properties of undefined',
      },
    },
  },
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

const issueEventReceivedTrigger = createTrigger({
  name: 'issue_event_received',
  displayName: 'Issue Event Received',
  description: 'Receives Sentry issue webhook events from an internal or public Sentry integration',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
  },
  sampleData: {
    action: 'created',
    resource: 'issue',
    data: {
      issue: {
        id: '1234567890',
        title: 'TypeError: Cannot read properties of undefined',
      },
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = context.payload.body as Record<string, any>
    if (body?.resource === 'issue' || body?.data?.issue) return [body]
    return []
  },
})

const alertEventReceivedTrigger = createTrigger({
  name: 'alert_event_received',
  displayName: 'Alert Event Received',
  description: 'Receives Sentry issue-alert or metric-alert webhook payloads',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
  },
  sampleData: {
    action: 'triggered',
    resource: 'metric_alert',
    data: {
      metric_alert: {
        id: '123',
        name: 'High failure rate',
      },
    },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const body = context.payload.body as Record<string, any>
    const resource = typeof body?.resource === 'string' ? body.resource : ''
    if (resource.includes('alert') || body?.data?.metric_alert || body?.data?.issue_alert) return [body]
    return []
  },
})

export const sentry = createPiece({
  displayName: 'Sentry',
  description: 'Application monitoring and error tracking platform',
  logoUrl: 'https://cdn.activepieces.com/pieces/sentry.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: sentryAuth,
  actions: [
    listOrganizationsAction,
    listProjectsAction,
    listTeamsAction,
    listIssuesAction,
    getIssueAction,
    updateIssueAction,
    resolveIssueAction,
    listEventsAction,
    getEventAction,
    listEventAttachmentsAction,
    getEventAttachmentAction,
    downloadEventAttachmentAction,
    listReleasesAction,
    createReleaseAction,
    createDeployAction,
    listDeploysAction,
    listReleaseFilesAction,
    getReleaseFileAction,
    uploadReleaseFileAction,
    deleteReleaseFileAction,
    bulkUpdateIssuesAction,
    bulkDeleteIssuesAction,
    customApiCallAction,
  ],
  triggers: [newOrUpdatedIssueTrigger, webhookEventReceivedTrigger, issueEventReceivedTrigger, alertEventReceivedTrigger],
})
