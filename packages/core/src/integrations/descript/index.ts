import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>

type DescriptAuthShape = {
  access_token?: string
  accessToken?: string
  secret_text?: string
  props?: {
    access_token?: string
    accessToken?: string
    secret_text?: string
  }
}

type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

const BASE_URL = 'https://descriptapi.com/v1'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const

function descriptToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as DescriptAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Descript API token is missing.')
  return token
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

function valueToQueryParam(value: unknown): string | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const serialized = valueToQueryParam(item)
        if (serialized !== undefined) query.append(key, serialized)
      }
      continue
    }
    const serialized = valueToQueryParam(value)
    if (serialized !== undefined) query.set(key, serialized)
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

async function readBody(response: Response): Promise<unknown> {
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

async function descriptRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
  queryParams?: JsonObject,
) {
  if (!path.startsWith('/')) throw new Error('Descript API path must start with /')
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(method)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  if (hasBody) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readBody(response)
  if (!response.ok) {
    const retryAfter = response.headers.get('retry-after')
    throw new Error(`Descript API error (${response.status}${retryAfter ? `, retry after ${retryAfter}s` : ''}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function customEndpointUrl(rawUrl: string, queryParams?: JsonObject): URL {
  let url: URL
  if (/^https?:\/\//i.test(rawUrl)) {
    url = new URL(rawUrl)
    if (url.origin !== new URL(BASE_URL).origin) {
      throw new Error('Descript custom API calls must stay on https://descriptapi.com')
    }
  } else {
    const path = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`
    url = new URL(`${BASE_URL}${path}`)
  }
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    const serialized = valueToQueryParam(value)
    if (serialized !== undefined) url.searchParams.set(key, serialized)
  }
  return url
}

function asStringRecord(value?: JsonObject): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (!hasValue(entry)) continue
    headers[key] = typeof entry === 'object' ? JSON.stringify(entry) : String(entry)
  }
  return headers
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return { fileName, data: bytes as never }
}

function transcriptExtension(format: string): string {
  if (format === 'markdown') return 'md'
  return format
}

async function listAllPages(
  token: string,
  path: string,
  queryParams: JsonObject,
  itemKey = 'data',
  limit = 100,
) {
  const results: unknown[] = []
  let cursor = hasValue(queryParams.cursor) ? String(queryParams.cursor) : undefined
  let pages = 0
  do {
    const page = await descriptRequest(token, path, 'GET', undefined, {
      ...queryParams,
      cursor,
      limit,
    })
    const data = objectValue(page)
    const items = data?.[itemKey]
    if (Array.isArray(items)) results.push(...items)
    cursor = objectValue(data?.pagination)?.next_cursor as string | undefined
    pages += 1
  } while (cursor && pages < 20)
  return results
}

function projectQuery(props: JsonObject): JsonObject {
  return cleanBody({
    name: props.name,
    folder_path: props.folderPath,
    created_by: props.createdBy,
    created_after: props.createdAfter,
    created_before: props.createdBefore,
    updated_after: props.updatedAfter,
    updated_before: props.updatedBefore,
    sort: props.sort,
    direction: props.direction,
    cursor: props.cursor,
    limit: props.limit,
  })
}

function jobQuery(props: JsonObject): JsonObject {
  return cleanBody({
    project_id: props.projectId,
    type: props.type,
    cursor: props.cursor,
    limit: props.limit,
    created_after: props.createdAfter,
    created_before: props.createdBefore,
  })
}

const importMediaAction = createAction({
  name: 'import_media',
  displayName: 'Import Media',
  description: 'Create or update a project by importing URL-based media, direct-upload placeholders, media sequences, and compositions.',
  requireAuth: true,
  props: {
    request: Property.Json({
      displayName: 'Import Request',
      description: 'Full request body for POST /jobs/import/project_media. Include callback_url to receive a job callback.',
      required: true,
    }),
  },
  async run(context) {
    const { request } = context.propsValue as unknown as { request: JsonObject }
    return descriptRequest(descriptToken(context.auth), '/jobs/import/project_media', 'POST', request)
  },
})

const uploadDirectMediaFileAction = createAction({
  name: 'upload_direct_media_file',
  displayName: 'Upload Direct Media File',
  description: 'PUT file bytes to a signed upload URL returned by the import media endpoint.',
  requireAuth: false,
  props: {
    uploadUrl: Property.ShortText({ displayName: 'Signed Upload URL', required: true }),
    file: Property.File({ displayName: 'File', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { uploadUrl: string; file: unknown; contentType?: string }
    const resolved = await resolveFileInput(props.file)
    const contentType = props.contentType || resolved.mimeType || 'application/octet-stream'
    const response = await fetch(props.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: new Blob([resolved.bytes], { type: contentType }),
    })
    const body = await readBody(response)
    if (!response.ok) throw new Error(`Descript direct upload failed (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
    return {
      success: true,
      status: response.status,
      fileName: resolved.filename,
      contentType,
    }
  },
})

const agentEditAction = createAction({
  name: 'agent_edit',
  displayName: 'Agent Edit',
  description: 'Run an Underlord agent edit against an existing project/composition or create a new project from a prompt.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    projectName: Property.ShortText({ displayName: 'Project Name', required: false }),
    compositionId: Property.ShortText({ displayName: 'Composition ID', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    model: Property.ShortText({ displayName: 'Model', required: false }),
    teamAccess: Property.StaticDropdown({
      displayName: 'Team Access',
      required: false,
      options: { options: ['edit', 'comment', 'view', 'none'].map(value => ({ label: value, value })) },
    }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return descriptRequest(descriptToken(context.auth), '/jobs/agent', 'POST', cleanBody({
      project_id: props.projectId,
      project_name: props.projectName,
      composition_id: props.compositionId,
      prompt: props.prompt,
      model: props.model,
      team_access: props.teamAccess,
      callback_url: props.callbackUrl,
      conversation_id: props.conversationId,
    }))
  },
})

const publishProjectAction = createAction({
  name: 'publish_project',
  displayName: 'Publish Project Media',
  description: 'Publish a project composition to a Descript share URL and signed download URL.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    compositionId: Property.ShortText({ displayName: 'Composition ID', required: false }),
    mediaType: Property.StaticDropdown({
      displayName: 'Media Type',
      required: false,
      defaultValue: 'Video',
      options: { options: [{ label: 'Video', value: 'Video' }, { label: 'Audio', value: 'Audio' }] },
    }),
    resolution: Property.StaticDropdown({
      displayName: 'Resolution',
      required: false,
      options: { options: ['480p', '720p', '1080p', '1440p', '4K'].map(value => ({ label: value, value })) },
    }),
    accessLevel: Property.StaticDropdown({
      displayName: 'Access Level',
      required: false,
      options: { options: ['public', 'unlisted', 'drive', 'private'].map(value => ({ label: value, value })) },
    }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return descriptRequest(descriptToken(context.auth), '/jobs/publish', 'POST', cleanBody({
      project_id: props.projectId,
      composition_id: props.compositionId,
      media_type: props.mediaType,
      resolution: props.resolution,
      access_level: props.accessLevel,
      callback_url: props.callbackUrl,
    }))
  },
})

const exportTranscriptAction = createAction({
  name: 'export_transcript',
  displayName: 'Export Transcript',
  description: 'Export a project composition transcript as txt, Markdown, HTML, RTF, or DOCX and write it to the file service.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    compositionId: Property.ShortText({ displayName: 'Composition ID', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: true,
      defaultValue: 'txt',
      options: { options: ['txt', 'markdown', 'html', 'rtf', 'docx'].map(value => ({ label: value, value })) },
    }),
    includeSpeakerLabels: Property.StaticDropdown({
      displayName: 'Speaker Labels',
      required: false,
      defaultValue: 'changes',
      options: { options: ['off', 'changes', 'every_paragraph'].map(value => ({ label: value, value })) },
    }),
    includeMarkers: Property.Checkbox({ displayName: 'Include Markers', required: false }),
    timecodes: Property.Json({ displayName: 'Timecodes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const response = await fetch(`${BASE_URL}/export/transcript`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${descriptToken(context.auth)}`,
        Accept: '*/*',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(cleanBody({
        project_id: props.projectId,
        composition_id: props.compositionId,
        format: props.format,
        include_speaker_labels: props.includeSpeakerLabels,
        include_markers: props.includeMarkers,
        timecodes: props.timecodes,
      })),
    })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      throw new Error(`Descript transcript export failed (${response.status}): ${new TextDecoder().decode(bytes)}`)
    }
    const format = String(props.format || 'txt')
    const file = await context.files.write(fileWriteInput(context, `descript-transcript.${transcriptExtension(format)}`, bytes))
    return {
      file,
      compositionId: response.headers.get('x-composition-id'),
      contentType: response.headers.get('content-type'),
    }
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List recent jobs with optional project, type, cursor, and date filters.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Job Type',
      required: false,
      options: {
        options: [
          { label: 'Import project media', value: 'import/project_media' },
          { label: 'Agent', value: 'agent' },
          { label: 'Publish', value: 'publish' },
        ],
      },
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    createdAfter: Property.DateTime({ displayName: 'Created After', required: false }),
    createdBefore: Property.DateTime({ displayName: 'Created Before', required: false }),
    fetchAll: Property.Checkbox({ displayName: 'Fetch All Pages', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { fetchAll?: boolean; limit?: number }
    const query = jobQuery(props)
    if (props.fetchAll) return listAllPages(descriptToken(context.auth), '/jobs', query, 'data', Math.min(Number(props.limit || 100), 100))
    return descriptRequest(descriptToken(context.auth), '/jobs', 'GET', undefined, query)
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job Status',
  description: 'Retrieve a job by ID.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { jobId } = context.propsValue as unknown as { jobId: string }
    return descriptRequest(descriptToken(context.auth), `/jobs/${encodeSegment(jobId)}`)
  },
})

const cancelJobAction = createAction({
  name: 'cancel_job',
  displayName: 'Cancel Job',
  description: 'Cancel a running Descript job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { jobId } = context.propsValue as unknown as { jobId: string }
    return descriptRequest(descriptToken(context.auth), `/jobs/${encodeSegment(jobId)}`, 'DELETE')
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects with official filters and cursor pagination.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name Contains', required: false }),
    folderPath: Property.ShortText({ displayName: 'Folder Path', required: false }),
    createdBy: Property.ShortText({ displayName: 'Created By', required: false }),
    createdAfter: Property.DateTime({ displayName: 'Created After', required: false }),
    createdBefore: Property.DateTime({ displayName: 'Created Before', required: false }),
    updatedAfter: Property.DateTime({ displayName: 'Updated After', required: false }),
    updatedBefore: Property.DateTime({ displayName: 'Updated Before', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      defaultValue: 'created_at',
      options: { options: ['name', 'created_at', 'updated_at', 'last_viewed_at'].map(value => ({ label: value, value })) },
    }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] },
    }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    fetchAll: Property.Checkbox({ displayName: 'Fetch All Pages', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { fetchAll?: boolean; limit?: number }
    const query = projectQuery(props)
    if (props.fetchAll) return listAllPages(descriptToken(context.auth), '/projects', query, 'data', Math.min(Number(props.limit || 100), 100))
    return descriptRequest(descriptToken(context.auth), '/projects', 'GET', undefined, query)
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get detailed project metadata, media files, and compositions.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return descriptRequest(descriptToken(context.auth), `/projects/${encodeSegment(projectId)}`)
  },
})

const checkStatusAction = createAction({
  name: 'check_status',
  displayName: 'Check API Status',
  description: 'Validate the Descript API token and API availability. The official docs mark this endpoint as work in progress.',
  requireAuth: true,
  props: {},
  async run(context) {
    return descriptRequest(descriptToken(context.auth), '/status')
  },
})

const createEditInDescriptImportUrlAction = createAction({
  name: 'create_edit_in_descript_import_url',
  displayName: 'Create Edit in Descript Import URL',
  description: 'Create a one-time partner import URL for the Edit in Descript flow.',
  requireAuth: true,
  props: {
    partnerDriveId: Property.ShortText({ displayName: 'Partner Drive ID', required: true }),
    projectSchema: Property.Json({ displayName: 'Project Schema', required: true }),
  },
  async run(context) {
    const { partnerDriveId, projectSchema } = context.propsValue as unknown as { partnerDriveId: string; projectSchema: JsonObject }
    return descriptRequest(descriptToken(context.auth), '/edit_in_descript/schema', 'POST', {
      partner_drive_id: partnerDriveId,
      project_schema: projectSchema,
    })
  },
})

const getPublishedProjectMetadataAction = createAction({
  name: 'get_published_project_metadata',
  displayName: 'Get Published Project Metadata',
  description: 'Retrieve metadata and signed download URL information for a published Descript project slug.',
  requireAuth: true,
  props: {
    publishedProjectSlug: Property.ShortText({ displayName: 'Published Project Slug', required: true }),
  },
  async run(context) {
    const { publishedProjectSlug } = context.propsValue as unknown as { publishedProjectSlug: string }
    return descriptRequest(descriptToken(context.auth), `/published_projects/${encodeSegment(publishedProjectSlug)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Descript Public API.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'Full https://descriptapi.com URL or relative /v1 path such as /projects', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: CUSTOM_API_METHODS.map(method => ({ label: method, value: method })) },
    }),
    headers: Property.Object({ displayName: 'Headers', description: 'Authorization is injected automatically.', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; method: string; headers?: JsonObject; queryParams?: JsonObject; body?: unknown; failsafe?: boolean }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) {
      throw new Error(`Unsupported Descript HTTP method: ${method}`)
    }
    const url = customEndpointUrl(props.url, props.queryParams)
    const headers = new Headers(asStringRecord(props.headers))
    headers.set('Authorization', `Bearer ${descriptToken(context.auth)}`)
    headers.set('Accept', 'application/json')
    const hasBody = props.body !== undefined && !['GET', 'HEAD'].includes(method)
    if (hasBody && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    try {
      const response = await fetch(url.toString(), {
        method,
        headers,
        ...(hasBody ? { body: JSON.stringify(props.body) } : {}),
      })
      const responseHeaders = Object.fromEntries(response.headers.entries())
      const body = await readBody(response)
      const result = { status: response.status, headers: responseHeaders, body }
      if (!response.ok) {
        const message = `Descript API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`
        if (props.failsafe) return message
        throw new Error(message)
      }
      return result
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function itemTimestamp(item: JsonObject): string {
  return String(item.stopped_at ?? item.updated_at ?? item.created_at ?? objectValue(item.progress)?.last_update_at ?? '')
}

function itemStatus(item: JsonObject): string {
  const result = objectValue(item.result)
  return String(item.job_state ?? result?.status ?? item.status ?? '')
}

function itemDedupeKey(prefix: string, item: JsonObject): string {
  const id = item.job_id ?? item.id ?? item.project_id ?? JSON.stringify(item).slice(0, 120)
  return `${prefix}:${id}:${itemStatus(item)}:${itemTimestamp(item)}`
}

async function pollCollection(
  store: PollingStore,
  storeKey: string,
  items: JsonObject[],
  prefix: string,
): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const key = String(item.job_id ?? item.id ?? item.project_id ?? JSON.stringify(item).slice(0, 120))
    const marker = `${itemStatus(item)}:${itemTimestamp(item)}`
    next[key] = marker
    if (previous[key] !== undefined && previous[key] !== marker) {
      changed.push({ ...item, _dedupe_key: itemDedupeKey(prefix, item) })
    }
  }
  await store.put(storeKey, next)
  return changed
}

function callbackBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function headerValue(headers: JsonObject | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function queryValue(query: unknown, name: string): string | undefined {
  const value = objectValue(query)?.[name]
  return hasValue(value) ? String(value) : undefined
}

function callbackSecretMatches(context: any, sharedSecret?: string): boolean | undefined {
  if (!sharedSecret) return undefined
  const body = callbackBody(context)
  const headers = objectValue(context.payload?.headers)
  const query = context.payload?.query ?? context.payload?.queryParams
  return [
    headerValue(headers, 'x-weavz-secret'),
    headerValue(headers, 'x-descript-weavz-secret'),
    queryValue(query, 'secret'),
    objectValue(body)?.secret,
  ].some(value => value === sharedSecret)
}

function callbackMatches(body: JsonObject, props: { jobTypes?: unknown[]; jobStates?: unknown[]; projectId?: string }): boolean {
  if (props.projectId && String(body.project_id ?? '') !== props.projectId) return false
  if (props.jobTypes?.length && !props.jobTypes.map(String).includes(String(body.job_type ?? ''))) return false
  if (props.jobStates?.length && !props.jobStates.map(String).includes(String(body.job_state ?? ''))) return false
  return true
}

const callbackInstructions = `## Setup Instructions

Add \`callback_url\` to Descript import, agent, or publish job requests and set it to:

\`{{webhookUrl}}\`

Descript's public API documentation does not define a callback signature header. If you need shared-secret checking, append \`?secret=<value>\` to the callback URL or send the same value in \`x-weavz-secret\` from an intermediary.`

const jobCallbackReceivedTrigger = createTrigger({
  name: 'job_callback_received',
  displayName: 'Job Callback Received',
  description: 'Receive Descript dynamic job callbacks for import, agent, and publish jobs.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({ value: callbackInstructions }),
    jobTypes: Property.Array({ displayName: 'Job Types', required: false }),
    jobStates: Property.Array({ displayName: 'Job States', required: false, defaultValue: ['stopped'] }),
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    sharedSecret: Property.ShortText({ displayName: 'Shared Secret', required: false }),
    requireSharedSecret: Property.Checkbox({ displayName: 'Require Shared Secret', required: false }),
  },
  sampleData: {
    job_id: 'job-1',
    job_type: 'agent',
    job_state: 'stopped',
    project_id: 'project-1',
    result: { status: 'success' },
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { jobTypes?: unknown[]; jobStates?: unknown[]; projectId?: string; sharedSecret?: string; requireSharedSecret?: boolean }
    const secretVerified = callbackSecretMatches(context, props.sharedSecret)
    if (props.requireSharedSecret && secretVerified !== true) return []
    const body = callbackBody(context)
    if (!callbackMatches(body, props)) return []
    return [{
      ...body,
      _dedupe_key: itemDedupeKey('descript:callback', body),
      ...(secretVerified !== undefined ? { _shared_secret_verified: secretVerified } : {}),
    }]
  },
})

const jobStatusChangedTrigger = createTrigger({
  name: 'job_status_changed',
  displayName: 'Job Status Changed',
  description: 'Poll Descript jobs and emit jobs whose state, result status, or timestamp changed after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    type: Property.StaticDropdown({
      displayName: 'Job Type',
      required: false,
      options: { options: [{ label: 'Import project media', value: 'import/project_media' }, { label: 'Agent', value: 'agent' }, { label: 'Publish', value: 'publish' }] },
    }),
    createdAfter: Property.DateTime({ displayName: 'Created After', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { job_id: 'job-1', job_type: 'agent', job_state: 'stopped', result: { status: 'success' } },
  async onEnable(context) {
    await context.store.put('jobs', {})
  },
  async onDisable(context) {
    await context.store.delete('jobs')
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const page = await descriptRequest(descriptToken(context.auth), '/jobs', 'GET', undefined, jobQuery({ ...props, limit: props.limit ?? 50 }))
    const items = objectValue(page)?.data
    return pollCollection(context.store, 'jobs', Array.isArray(items) ? items.filter((item): item is JsonObject => Boolean(objectValue(item))) : [], 'descript:job')
  },
})

const projectUpdatedTrigger = createTrigger({
  name: 'project_updated',
  displayName: 'Project Updated',
  description: 'Poll Descript projects sorted by updated time and emit projects changed after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name Contains', required: false }),
    folderPath: Property.ShortText({ displayName: 'Folder Path', required: false }),
    updatedAfter: Property.DateTime({ displayName: 'Updated After', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'project-1', name: 'Marketing Video', updated_at: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('projects', {})
  },
  async onDisable(context) {
    await context.store.delete('projects')
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const page = await descriptRequest(descriptToken(context.auth), '/projects', 'GET', undefined, projectQuery({
      ...props,
      sort: 'updated_at',
      direction: 'desc',
      limit: props.limit ?? 50,
    }))
    const items = objectValue(page)?.data
    return pollCollection(context.store, 'projects', Array.isArray(items) ? items.filter((item): item is JsonObject => Boolean(objectValue(item))) : [], 'descript:project')
  },
})

export const descript = createPiece({
  displayName: 'Descript',
  description: 'AI-powered video and audio editing API for media import, Underlord edits, publishing, transcripts, jobs, and projects',
  logoUrl: 'https://weavz.io/integrations/descript.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'A Descript API token scoped to a specific Drive.',
    required: true,
  }),
  actions: [
    importMediaAction,
    uploadDirectMediaFileAction,
    agentEditAction,
    publishProjectAction,
    exportTranscriptAction,
    listJobsAction,
    getJobAction,
    cancelJobAction,
    listProjectsAction,
    getProjectAction,
    checkStatusAction,
    createEditInDescriptImportUrlAction,
    getPublishedProjectMetadataAction,
    customApiCallAction,
  ],
  triggers: [
    jobCallbackReceivedTrigger,
    jobStatusChangedTrigger,
    projectUpdatedTrigger,
  ],
})
