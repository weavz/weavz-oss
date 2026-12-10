import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>

const API_BASE_URL = 'https://api.agorapulse.com'
const MUTATION_METHODS = new Set<HttpMethod>(['POST', 'PUT', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text.trim()) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function encodeSegment(value: unknown, label: string): string {
  return encodeURIComponent(requiredString(value, label))
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Agorapulse API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Agorapulse API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const normalized = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  if (!normalized.startsWith('/v1.0/') || normalized.includes('://') || normalized.includes('..')) {
    throw new Error('Agorapulse API path must be a relative /v1.0/ path without traversal.')
  }
  return normalized
}

function requestUrl(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function apiKey(auth: unknown): string {
  return secretTextValue(auth, 'Agorapulse API key')
}

async function agorapulseRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: HttpMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    'X-API-KEY': apiKey(auth),
    Accept: 'application/json',
  }
  const init: RequestInit = { method, headers, redirect: 'manual' }
  if (options.body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(requestUrl(path, options.query), init)
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`Agorapulse rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Agorapulse API error (${response.status}).`) }
  const text = await response.text()
  const parsed = parseJson(text)
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

async function uploadToPresignedUrl(uploadUrl: unknown, file: unknown, requiredHeaders: unknown): Promise<JsonRecord> {
  const url = requiredString(uploadUrl, 'Upload URL')
  if (!/^https:\/\//i.test(url)) throw new Error('Upload URL must be HTTPS.')
  const resolved = await resolveFileInput(file, { defaultFilename: 'agorapulse-upload' })
  const headers: Record<string, string> = {
    'Content-Type': resolved.mimeType || 'application/octet-stream',
    ...Object.fromEntries(Object.entries(jsonObject(requiredHeaders, 'Required Headers')).map(([key, value]) => [key, String(value)])),
  }
  const response = await fetch(url, {
    method: 'PUT',
    redirect: 'manual',
    headers,
    body: resolved.bytes,
  })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`Agorapulse rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Agorapulse presigned upload error (${response.status}).`) }
  const text = await response.text()
  return cleanObject({
    success: true,
    status: response.status,
    contentType: response.headers.get('content-type'),
    response: parseJson(text),
  })
}

function orgWorkspacePath(props: JsonRecord, domain: string, suffix = ''): string {
  return `/v1.0/${domain}/organizations/${encodeSegment(props.organizationId, 'Organization ID')}/workspaces/${encodeSegment(props.workspaceId, 'Workspace ID')}${suffix}`
}

function profileReportPath(props: JsonRecord, suffix: string): string {
  return `${orgWorkspacePath(props, 'report')}/profiles/${encodeSegment(props.profileUid, 'Profile UID')}/insights/${suffix}`
}

function reportQuery(props: JsonRecord): JsonRecord {
  return cleanObject({ since: props.since, until: props.until, ...jsonObject(props.query, 'Query Params') })
}

function noteBody(props: JsonRecord): JsonRecord {
  return cleanObject({
    title: props.title,
    body: props.bodyText,
    color: props.color,
    startDate: props.startDate,
    endDate: props.endDate,
    profileUids: stringList(props.profileUids, 'Profile UIDs'),
    ...jsonObject(props.additionalFields, 'Additional Fields'),
    ...jsonObject(props.body, 'Body'),
  })
}

function postBody(props: JsonRecord, includeProfileUids: boolean): JsonRecord {
  return cleanObject({
    text: props.text,
    type: props.type,
    link: props.link,
    labels: stringList(props.labels, 'Labels'),
    mediaUrls: stringList(props.mediaUrls, 'Media URLs'),
    scheduling: jsonArray(props.scheduling, 'Scheduling'),
    profileUids: includeProfileUids ? stringList(props.profileUids, 'Profile UIDs') : undefined,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
    ...jsonObject(props.body, 'Body'),
  })
}

function extractItems(response: unknown): JsonRecord[] {
  if (Array.isArray(response)) return response.filter(isRecord)
  if (!isRecord(response)) return []
  for (const key of ['items', 'messages', 'notes', 'data', 'results', 'organizations', 'workspaces', 'profiles']) {
    const value = response[key]
    if (Array.isArray(value)) return value.filter(isRecord)
    if (isRecord(value) && Array.isArray(value.items)) return value.items.filter(isRecord)
  }
  return []
}

function itemId(item: JsonRecord): string | undefined {
  const id = item.id ?? item.uid ?? item.itemId ?? item.messageId ?? item.conversationId ?? item.profileUid
  return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined
}

function requireBooleanConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

const organizationIdProp = Property.ShortText({ displayName: 'Organization ID', required: true })
const workspaceIdProp = Property.ShortText({ displayName: 'Workspace ID', required: true })
const profileUidProp = Property.ShortText({ displayName: 'Profile UID', required: true })
const accountUidProp = Property.ShortText({ displayName: 'Account UID', required: true })
const sinceProp = Property.ShortText({ displayName: 'Since', description: 'ISO date or datetime.', required: false })
const untilProp = Property.ShortText({ displayName: 'Until', description: 'ISO date or datetime.', required: false })
const requiredSinceProp = Property.ShortText({ displayName: 'Since', description: 'Required ISO date or datetime.', required: true })
const requiredUntilProp = Property.ShortText({ displayName: 'Until', description: 'Required ISO date or datetime.', required: true })
const queryProp = Property.Json({ displayName: 'Query Params', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional current Agorapulse fields to merge into the request body.', required: false })
const bodyProp = Property.Json({ displayName: 'Body', description: 'Raw JSON body merged with named fields.', required: false })

const postTypeProp = Property.StaticDropdown({
  displayName: 'Post Type',
  required: true,
  options: {
    options: [
      { label: 'Text', value: 'TEXT' },
      { label: 'Photo', value: 'PHOTO' },
      { label: 'Video', value: 'VIDEO' },
      { label: 'Photo And Video', value: 'PHOTO_AND_VIDEO' },
      { label: 'Link', value: 'LINK' },
      { label: 'PDF', value: 'PDF' },
    ],
  },
})

const noteColorProp = Property.StaticDropdown({
  displayName: 'Color',
  required: true,
  options: {
    options: ['BLUE', 'RED', 'YELLOW', 'GREEN', 'PURPLE', 'PINK', 'ORANGE', 'MINT', 'CYAN', 'GREY'].map(value => ({ label: value, value })),
  },
})

const healthCheck = createAction({
  name: 'health_check',
  displayName: 'Health Check',
  description: 'Check Agorapulse API health.',
  requireAuth: true,
  props: {},
  async run(context) {
    return agorapulseRequest(context.auth, '/v1.0/report/health')
  },
})

const listOrganizations = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Agorapulse organizations available to the API key.',
  requireAuth: true,
  props: { apiVersion: Property.ShortText({ displayName: 'API Version', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, '/v1.0/core/organizations', { query: cleanObject({ v: props.apiVersion }) })
  },
})

const listWorkspaces = createAction({
  name: 'list_workspaces',
  displayName: 'List Workspaces',
  description: 'List workspaces in an Agorapulse organization.',
  requireAuth: true,
  props: { organizationId: organizationIdProp, apiVersion: Property.ShortText({ displayName: 'API Version', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, `/v1.0/core/organizations/${encodeSegment(props.organizationId, 'Organization ID')}/workspaces`, { query: cleanObject({ v: props.apiVersion }) })
  },
})

const listProfiles = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List social profiles in an Agorapulse workspace.',
  requireAuth: true,
  props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, apiVersion: Property.ShortText({ displayName: 'API Version', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, `/v1.0/core/organizations/${encodeSegment(props.organizationId, 'Organization ID')}/workspaces/${encodeSegment(props.workspaceId, 'Workspace ID')}/profiles`, { query: cleanObject({ v: props.apiVersion }) })
  },
})

function createReportAction(name: string, displayName: string, description: string, report: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, profileUid: profileUidProp, since: requiredSinceProp, until: requiredUntilProp, query: queryProp },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return agorapulseRequest(context.auth, profileReportPath(props, report), { query: reportQuery(props) })
    },
  })
}

const getAudienceReport = createReportAction('get_audience_report', 'Get Audience Report', 'Get audience insights for a profile and date range.', 'audience')
const getCommunityManagementReport = createReportAction('get_community_management_report', 'Get Community Management Report', 'Get community-management insights for a profile and date range.', 'communitymanagement')
const getContentReport = createReportAction('get_content_report', 'Get Content Report', 'Get content performance insights for a profile and date range.', 'content')

const searchCalendarNotes = createAction({
  name: 'search_calendar_notes',
  displayName: 'Search Calendar Notes',
  description: 'Search Agorapulse publishing calendar notes.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    since: sinceProp,
    until: untilProp,
    profileUids: Property.ShortText({ displayName: 'Profile UIDs', description: 'Comma-separated or JSON array.', required: false }),
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', '/notes'), {
      query: cleanObject({ since: props.since, until: props.until, profileUids: stringList(props.profileUids, 'Profile UIDs'), ...jsonObject(props.query, 'Query Params') }),
    })
  },
})

const createCalendarNote = createAction({
  name: 'create_calendar_note',
  displayName: 'Create Calendar Note',
  description: 'Create an Agorapulse publishing calendar note.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    bodyText: Property.LongText({ displayName: 'Body', required: false }),
    color: noteColorProp,
    startDate: Property.ShortText({ displayName: 'Start Date', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', required: true }),
    profileUids: Property.ShortText({ displayName: 'Profile UIDs', description: 'Comma-separated or JSON array.', required: false }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', '/notes'), { method: 'POST', body: noteBody(props) })
  },
})

const updateCalendarNote = createAction({
  name: 'update_calendar_note',
  displayName: 'Update Calendar Note',
  description: 'Update an Agorapulse publishing calendar note.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    noteUid: Property.ShortText({ displayName: 'Note UID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    bodyText: Property.LongText({ displayName: 'Body', required: false }),
    color: noteColorProp,
    startDate: Property.ShortText({ displayName: 'Start Date', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', required: true }),
    profileUids: Property.ShortText({ displayName: 'Profile UIDs', description: 'Comma-separated or JSON array.', required: false }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', `/notes/${encodeSegment(props.noteUid, 'Note UID')}`), { method: 'PUT', body: noteBody(props) })
  },
})

const deleteCalendarNote = createAction({
  name: 'delete_calendar_note',
  displayName: 'Delete Calendar Note',
  description: 'Delete an Agorapulse publishing calendar note.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    noteUid: Property.ShortText({ displayName: 'Note UID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireBooleanConfirmation(props.confirmDelete, 'Confirm Delete must be checked before deleting an Agorapulse calendar note.')
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', `/notes/${encodeSegment(props.noteUid, 'Note UID')}`), { method: 'DELETE' })
  },
})

const createSimpleDraft = createAction({
  name: 'create_simple_draft',
  displayName: 'Create Simple Draft',
  description: 'Create a simple Agorapulse post draft for review and approval.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    text: Property.LongText({ displayName: 'Text', required: false }),
    type: postTypeProp,
    link: Property.ShortText({ displayName: 'Link', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated or JSON array.', required: false }),
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', description: 'Comma-separated or JSON array.', required: false }),
    scheduling: Property.Json({ displayName: 'Scheduling', description: 'JSON array of profileUid and optional publishingDates entries.', required: false }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', '/simple-drafts'), { method: 'POST', body: postBody(props, false) })
  },
})

const createScheduledPost = createAction({
  name: 'create_scheduled_post',
  displayName: 'Create Scheduled Post',
  description: 'Schedule a social post through Agorapulse.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    text: Property.LongText({ displayName: 'Text', required: false }),
    type: postTypeProp,
    link: Property.ShortText({ displayName: 'Link', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated or JSON array.', required: false }),
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', description: 'Comma-separated or JSON array.', required: false }),
    scheduling: Property.Json({ displayName: 'Scheduling', description: 'Required JSON array of profileUid and publishingDates entries.', required: true }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', '/simple-schedule-posts'), { method: 'POST', body: postBody(props, false) })
  },
})

const publishPostNow = createAction({
  name: 'publish_post_now',
  displayName: 'Publish Post Now',
  description: 'Publish a social post immediately through Agorapulse.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    text: Property.LongText({ displayName: 'Text', required: false }),
    type: postTypeProp,
    link: Property.ShortText({ displayName: 'Link', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated or JSON array.', required: false }),
    mediaUrls: Property.ShortText({ displayName: 'Media URLs', description: 'Comma-separated or JSON array.', required: false }),
    profileUids: Property.ShortText({ displayName: 'Profile UIDs', description: 'Comma-separated or JSON array.', required: true }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'publishing', '/simple-schedule-posts:publish-now'), { method: 'POST', body: postBody(props, true) })
  },
})

const requestMediaUploadUrl = createAction({
  name: 'request_media_upload_url',
  displayName: 'Request Media Upload URL',
  description: 'Request a presigned URL for uploading a media asset to the Agorapulse content library.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    extension: Property.ShortText({ displayName: 'Extension', required: true }),
    fileSize: Property.Number({ displayName: 'File Size Bytes', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: true }),
    origin: Property.ShortText({ displayName: 'Origin', required: true, defaultValue: 'weavz' }),
    contentStudioSessionId: Property.ShortText({ displayName: 'Content Studio Session ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'library', '/studio/media/upload'), {
      method: 'POST',
      body: cleanObject({
        extension: props.extension,
        fileSize: props.fileSize,
        contentType: props.contentType,
        origin: props.origin,
        contentStudioSessionId: props.contentStudioSessionId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const uploadFileToPresignedUrl = createAction({
  name: 'upload_file_to_presigned_url',
  displayName: 'Upload File To Presigned URL',
  description: 'Upload a file with HTTP PUT to an Agorapulse presigned upload URL.',
  requireAuth: true,
  props: {
    uploadUrl: Property.LongText({ displayName: 'Upload URL', required: true }),
    file: Property.File({ displayName: 'File', required: true }),
    requiredHeaders: Property.Json({ displayName: 'Required Headers', description: 'Headers returned by request_media_upload_url.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return uploadToPresignedUrl(props.uploadUrl, props.file, props.requiredHeaders)
  },
})

const uploadMediaAsset = createAction({
  name: 'upload_media_asset',
  displayName: 'Upload Media Asset',
  description: 'Request an Agorapulse media upload URL and upload the file in one action.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    file: Property.File({ displayName: 'File', required: true }),
    extension: Property.ShortText({ displayName: 'Extension Override', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type Override', required: false }),
    origin: Property.ShortText({ displayName: 'Origin', required: true, defaultValue: 'weavz' }),
    contentStudioSessionId: Property.ShortText({ displayName: 'Content Studio Session ID', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const resolved = await resolveFileInput(props.file, { defaultFilename: 'agorapulse-upload' })
    const extension = props.extension || (resolved.filename.includes('.') ? resolved.filename.split('.').pop() : undefined)
    const upload = await agorapulseRequest<JsonRecord>(context.auth, orgWorkspacePath(props, 'library', '/studio/media/upload'), {
      method: 'POST',
      body: cleanObject({
        extension,
        fileSize: resolved.bytes.byteLength,
        contentType: props.contentType || resolved.mimeType || 'application/octet-stream',
        origin: props.origin,
        contentStudioSessionId: props.contentStudioSessionId,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
    const uploaded = await uploadToPresignedUrl(upload.uploadUrl, props.file, upload.requiredHeaders)
    return cleanObject({ ...upload, upload: uploaded })
  },
})

const findInboxItems = createAction({
  name: 'find_inbox_items',
  displayName: 'Find Inbox Items',
  description: 'Find Agorapulse social inbox items such as comments, messages, reviews, and posts.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    accountUids: Property.ShortText({ displayName: 'Account UIDs', description: 'Comma-separated or JSON array.', required: false }),
    toReview: Property.Checkbox({ displayName: 'To Review', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated or JSON array.', required: false }),
    sentiments: Property.ShortText({ displayName: 'Sentiments', description: 'Comma-separated or JSON array.', required: false }),
    types: Property.ShortText({ displayName: 'Types', description: 'Comma-separated or JSON array, e.g. COMMENT, PRIVATE_MESSAGE.', required: false }),
    since: sinceProp,
    until: untilProp,
    offset: Property.ShortText({ displayName: 'Offset', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] },
    }),
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'inbox', '/items'), {
      query: cleanObject({
        accountUids: stringList(props.accountUids, 'Account UIDs'),
        toReview: props.toReview,
        labels: stringList(props.labels, 'Labels'),
        sentiments: stringList(props.sentiments, 'Sentiments'),
        types: stringList(props.types, 'Types'),
        since: props.since,
        until: props.until,
        offset: props.offset,
        limit: props.limit,
        order: props.order,
        ...jsonObject(props.query, 'Query Params'),
      }),
    })
  },
})

const getConversationMessages = createAction({
  name: 'get_conversation_messages',
  displayName: 'Get Conversation Messages',
  description: 'Get messages in an Agorapulse inbox conversation.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    accountUid: accountUidProp,
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    since: sinceProp,
    until: untilProp,
    offset: Property.ShortText({ displayName: 'Offset', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] },
    }),
    query: queryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'inbox', `/accounts/${encodeSegment(props.accountUid, 'Account UID')}/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages`), {
      query: cleanObject({ since: props.since, until: props.until, offset: props.offset, limit: props.limit, order: props.order, ...jsonObject(props.query, 'Query Params') }),
    })
  },
})

const replyToItem = createAction({
  name: 'reply_to_item',
  displayName: 'Reply To Item',
  description: 'Reply publicly or privately to an Agorapulse inbox item.',
  requireAuth: true,
  props: {
    organizationId: organizationIdProp,
    workspaceId: workspaceIdProp,
    accountUid: accountUidProp,
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    privateReply: Property.Checkbox({ displayName: 'Private Reply', required: false, defaultValue: false }),
    excludedUsers: Property.ShortText({ displayName: 'Excluded Users', description: 'Comma-separated or JSON array for Twitter-specific mention exclusions.', required: false }),
    additionalFields: additionalFieldsProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return agorapulseRequest(context.auth, orgWorkspacePath(props, 'inbox', `/accounts/${encodeSegment(props.accountUid, 'Account UID')}/reply`), {
      method: 'POST',
      body: cleanObject({
        itemId: props.itemId,
        message: props.message,
        privateReply: props.privateReply,
        excludedUsers: stringList(props.excludedUsers, 'Excluded Users'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
        ...jsonObject(props.body, 'Body'),
      }),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom JSON call to the current Agorapulse /v1.0 API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Agorapulse path starting with /v1.0/.', required: true }),
    query: queryProp,
    body: bodyProp,
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Non-GET Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = props.method as HttpMethod
    if (MUTATION_METHODS.has(method)) requireBooleanConfirmation(props.confirmMutation, 'Confirm Non-GET Mutation must be checked for mutating custom Agorapulse calls.')
    return agorapulseRequest(context.auth, requiredString(props.path, 'Path'), {
      method,
      query: jsonObject(props.query, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

async function listForTrigger(auth: unknown, path: string, props: JsonRecord, query: JsonRecord): Promise<JsonRecord[]> {
  const response = await agorapulseRequest(auth, path, { query: cleanObject({ limit: 25, ...query, ...jsonObject(props.query, 'Query Params') }) })
  return extractItems(response)
}

function createCollectionTrigger(config: {
  name: string
  displayName: string
  description: string
  path: (props: JsonRecord) => string
  query: (props: JsonRecord) => JsonRecord
  props: PropertyMap
  storeKey: string
  sampleData: JsonRecord
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { ...config.props, query: queryProp },
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const items = await listForTrigger(context.auth, config.path(props), props, config.query(props))
      await context.store.put(config.storeKey, JSON.stringify(items.map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const items = await listForTrigger(context.auth, config.path(props), props, config.query(props))
      const seen = new Set(JSON.parse(((await context.store.get(config.storeKey)) as string | null) ?? '[]') as string[])
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id && !seen.has(id)
      })
      for (const item of items) {
        const id = itemId(item)
        if (id) seen.add(id)
      }
      await context.store.put(config.storeKey, JSON.stringify([...seen].slice(-1000)))
      return fresh
    },
  })
}

function createReportChangedTrigger(name: string, displayName: string, description: string, report: string, storeKey: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, profileUid: profileUidProp, since: requiredSinceProp, until: requiredUntilProp, query: queryProp },
    sampleData: { data: [{ date: '2026-06-30', followers: 1234 }] },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const current = await agorapulseRequest(context.auth, profileReportPath(props, report), { query: reportQuery(props) })
      await context.store.put(storeKey, JSON.stringify(current))
    },
    async onDisable(context) {
      await context.store.delete(storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const current = await agorapulseRequest(context.auth, profileReportPath(props, report), { query: reportQuery(props) })
      const previous = ((await context.store.get(storeKey)) as string | null) ?? ''
      const next = JSON.stringify(current)
      await context.store.put(storeKey, next)
      return previous && previous !== next ? [current] : []
    },
  })
}

const newCalendarNote = createCollectionTrigger({
  name: 'new_calendar_note',
  displayName: 'New Calendar Note',
  description: 'Triggers when a new Agorapulse calendar note appears in the selected search window.',
  path: props => orgWorkspacePath(props, 'publishing', '/notes'),
  query: props => cleanObject({ since: props.since, until: props.until, profileUids: stringList(props.profileUids, 'Profile UIDs') }),
  props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, since: sinceProp, until: untilProp, profileUids: Property.ShortText({ displayName: 'Profile UIDs', required: false }) },
  storeKey: 'agorapulseCalendarNoteIds',
  sampleData: { uid: 'note_123', title: 'Campaign launch', startDate: '2026-06-30T00:00:00.000Z' },
})

const newInboxItem = createCollectionTrigger({
  name: 'new_inbox_item',
  displayName: 'New Inbox Item',
  description: 'Triggers when a new Agorapulse inbox item appears.',
  path: props => orgWorkspacePath(props, 'inbox', '/items'),
  query: props => cleanObject({ accountUids: stringList(props.accountUids, 'Account UIDs'), since: props.since, until: props.until, order: 'DESC' }),
  props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, accountUids: Property.ShortText({ displayName: 'Account UIDs', required: false }), since: sinceProp, until: untilProp },
  storeKey: 'agorapulseInboxItemIds',
  sampleData: { id: 'item_123', type: 'COMMENT', message: 'Can you share pricing?' },
})

const inboxItemNeedsReview = createCollectionTrigger({
  name: 'inbox_item_needs_review',
  displayName: 'Inbox Item Needs Review',
  description: 'Triggers when a new Agorapulse inbox item that needs review appears.',
  path: props => orgWorkspacePath(props, 'inbox', '/items'),
  query: props => cleanObject({ accountUids: stringList(props.accountUids, 'Account UIDs'), since: props.since, until: props.until, toReview: true, order: 'DESC' }),
  props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, accountUids: Property.ShortText({ displayName: 'Account UIDs', required: false }), since: sinceProp, until: untilProp },
  storeKey: 'agorapulseReviewItemIds',
  sampleData: { id: 'item_456', type: 'PRIVATE_MESSAGE', toReview: true, message: 'Need help' },
})

const newConversationMessage = createCollectionTrigger({
  name: 'new_conversation_message',
  displayName: 'New Conversation Message',
  description: 'Triggers when a new message appears in a specific Agorapulse inbox conversation.',
  path: props => orgWorkspacePath(props, 'inbox', `/accounts/${encodeSegment(props.accountUid, 'Account UID')}/conversations/${encodeSegment(props.conversationId, 'Conversation ID')}/messages`),
  query: props => cleanObject({ since: props.since, until: props.until, order: 'DESC' }),
  props: { organizationId: organizationIdProp, workspaceId: workspaceIdProp, accountUid: accountUidProp, conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }), since: sinceProp, until: untilProp },
  storeKey: 'agorapulseConversationMessageIds',
  sampleData: { id: 'msg_123', conversationId: 'conv_123', message: 'Thanks for the reply.' },
})

const audienceReportChanged = createReportChangedTrigger('audience_report_changed', 'Audience Report Changed', 'Triggers when a polled Agorapulse audience report changes.', 'audience', 'agorapulseAudienceReport')
const contentReportChanged = createReportChangedTrigger('content_report_changed', 'Content Report Changed', 'Triggers when a polled Agorapulse content report changes.', 'content', 'agorapulseContentReport')
const communityManagementReportChanged = createReportChangedTrigger('community_management_report_changed', 'Community Management Report Changed', 'Triggers when a polled Agorapulse community-management report changes.', 'communitymanagement', 'agorapulseCommunityReport')

export const agorapulse = createPiece({
  displayName: 'Agorapulse',
  auth: PieceAuth.SecretText({
    displayName: 'Agorapulse API Key',
    description: 'API key sent in the X-API-KEY header.',
    required: true,
  }),
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/agorapulse.png',
  authors: ['weavz'],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  actions: [
    healthCheck,
    listOrganizations,
    listWorkspaces,
    listProfiles,
    getAudienceReport,
    getCommunityManagementReport,
    getContentReport,
    searchCalendarNotes,
    createCalendarNote,
    updateCalendarNote,
    deleteCalendarNote,
    createSimpleDraft,
    createScheduledPost,
    publishPostNow,
    requestMediaUploadUrl,
    uploadFileToPresignedUrl,
    uploadMediaAsset,
    findInboxItems,
    getConversationMessages,
    replyToItem,
    customApiCall,
  ],
  triggers: [
    newCalendarNote,
    newInboxItem,
    inboxItemNeedsReview,
    newConversationMessage,
    audienceReportChanged,
    contentReportChanged,
    communityManagementReportChanged,
  ],
})
