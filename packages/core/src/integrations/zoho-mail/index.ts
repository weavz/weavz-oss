import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type ZohoMailAuth = {
  access_token?: string
  props?: { location?: string }
}

const ZOHO_MAIL_LOCATIONS = new Set(['zoho.eu', 'zoho.com', 'zoho.com.au', 'zoho.jp', 'zoho.in', 'zohocloud.ca'])

const zohoMailAuth = PieceAuth.OAuth2({
  props: {
    location: Property.StaticDropdown({
      displayName: 'Location',
      description: 'The location of your Zoho Mail account.',
      required: true,
      options: {
        options: [
          { label: 'zoho.eu (Europe)', value: 'zoho.eu' },
          { label: 'zoho.com (United States)', value: 'zoho.com' },
          { label: 'zoho.com.au (Australia)', value: 'zoho.com.au' },
          { label: 'zoho.jp (Japan)', value: 'zoho.jp' },
          { label: 'zoho.in (India)', value: 'zoho.in' },
          { label: 'zohocloud.ca (Canada)', value: 'zohocloud.ca' },
        ],
      },
    }),
  },
  description: 'Connect your Zoho Mail account with OAuth.',
  scope: [
    'ZohoMail.accounts.READ',
    'ZohoMail.messages.ALL',
    'ZohoMail.folders.ALL',
    'ZohoMail.organization.accounts.READ',
    'ZohoMail.tags.ALL',
  ],
  authUrl: 'https://accounts.{location}/oauth/v2/auth',
  tokenUrl: 'https://accounts.{location}/oauth/v2/token',
  required: true,
})

function getAuth(auth: unknown): { accessToken: string; location: string } {
  const value = auth as ZohoMailAuth
  const accessToken = value?.access_token
  if (!accessToken) throw new Error('Zoho Mail OAuth access token is required')
  const location = value.props?.location || 'zoho.com'
  if (!ZOHO_MAIL_LOCATIONS.has(location)) throw new Error(`Unsupported Zoho Mail location: ${location}`)
  return { accessToken, location }
}

function apiBase(location: string): string {
  return `https://mail.${location}/api`
}

function parseJsonValue(value: unknown, fallback: unknown): unknown {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return fallback
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function removeEmpty(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result
}

function buildUrl(auth: unknown, resourceUri: string, query?: Record<string, unknown>): string {
  const { location } = getAuth(auth)
  const base = apiBase(location)
  const url = resourceUri.startsWith('http://') || resourceUri.startsWith('https://')
    ? new URL(resourceUri)
    : new URL(`${base}${resourceUri.startsWith('/') ? resourceUri : `/${resourceUri}`}`)
  if (url.origin !== `https://mail.${location}` || !url.pathname.startsWith('/api')) {
    throw new Error(`Zoho Mail API calls must target ${base}`)
  }
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) if (item !== undefined && item !== null) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
  return url.toString()
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function maybeThrowZohoStatus(body: unknown): void {
  if (!body || typeof body !== 'object') return
  const status = (body as { status?: { code?: unknown; description?: unknown } }).status
  const code = Number(status?.code)
  if (Number.isFinite(code) && code >= 400) {
    throw new Error(`Zoho Mail API error (${code}): ${String(status?.description ?? 'request failed')}`)
  }
}

async function zohoMailRequest<T = unknown>(
  auth: unknown,
  method: string,
  resourceUri: string,
  options: { query?: Record<string, unknown>; body?: unknown; headers?: Record<string, string>; rawBody?: BodyInit } = {},
): Promise<T> {
  const { accessToken } = getAuth(auth)
  const hasRawBody = options.rawBody !== undefined
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Zoho-oauthtoken ${accessToken}`,
    ...options.headers,
  }
  if (!hasRawBody) headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
  const response = await fetch(buildUrl(auth, resourceUri, options.query), {
    method,
    headers,
    body: ['GET', 'HEAD'].includes(method) ? undefined : hasRawBody ? options.rawBody : JSON.stringify(options.body ?? {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Zoho Mail API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  maybeThrowZohoStatus(parsed)
  return parsed as T
}

async function zohoMailBinaryRequest(
  auth: unknown,
  resourceUri: string,
  query?: Record<string, unknown>,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const { accessToken } = getAuth(auth)
  const response = await fetch(buildUrl(auth, resourceUri, query), {
    method: 'GET',
    headers: {
      Accept: 'application/octet-stream',
      Authorization: `Zoho-oauthtoken ${accessToken}`,
    },
  })
  if (!response.ok) {
    const parsed = await parseResponse(response)
    throw new Error(`Zoho Mail API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function safeFileName(value: unknown, fallback = 'attachment.bin'): string {
  const fileName = String(value || fallback).replace(/[\\/:*?"<>|]+/g, '-').replace(/^\.+/, '').trim()
  return fileName || fallback
}

function mailResourcePath(accountId: unknown, folderId: unknown, messageId: unknown, suffix: string): string {
  return `/accounts/${encodeURIComponent(String(accountId))}/folders/${encodeURIComponent(String(folderId))}/messages/${encodeURIComponent(String(messageId))}${suffix}`
}

function dataArray(value: unknown): JsonObject[] {
  const data = (value as { data?: unknown })?.data
  return Array.isArray(data) ? data as JsonObject[] : []
}

function dataObject(value: unknown): JsonObject {
  const data = (value as { data?: unknown })?.data
  return data && typeof data === 'object' && !Array.isArray(data) ? data as JsonObject : {}
}

function disabledOptions(placeholder: string) {
  return { disabled: true, placeholder, options: [] }
}

function accountId(params: { displayName: string; description?: string; required: boolean }) {
  return Property.Dropdown({
    auth: zohoMailAuth,
    displayName: params.displayName,
    description: params.description,
    refreshers: [],
    required: params.required,
    options: async ({ auth }) => {
      if (!auth) return disabledOptions('Please connect your account first.')
      const response = await zohoMailRequest(auth, 'GET', '/accounts')
      return {
        disabled: false,
        options: dataArray(response).map((account) => ({
          label: String(account.displayName || account.accountDisplayName || account.primaryEmailAddress || account.accountId),
          value: String(account.accountId),
        })),
      }
    },
  })
}

function folderId(params: { displayName: string; description?: string; required: boolean }) {
  return Property.Dropdown({
    auth: zohoMailAuth,
    displayName: params.displayName,
    description: params.description,
    refreshers: ['accountId'],
    required: params.required,
    options: async ({ auth, accountId }) => {
      if (!auth) return disabledOptions('Please connect your account first.')
      if (!accountId) return disabledOptions('Please select Account first.')
      const response = await zohoMailRequest(auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}/folders`)
      return {
        disabled: false,
        options: dataArray(response).map((folder) => ({
          label: String(folder.path || folder.folderName || folder.folderId),
          value: String(folder.folderId),
        })),
      }
    },
  })
}

function messageId(params: { displayName: string; description?: string; required: boolean }) {
  return Property.Dropdown({
    auth: zohoMailAuth,
    displayName: params.displayName,
    description: params.description,
    refreshers: ['accountId', 'folderId'],
    required: params.required,
    options: async ({ auth, accountId, folderId }) => {
      if (!auth) return disabledOptions('Please connect your account first.')
      if (!accountId) return disabledOptions('Please select Account first.')
      if (!folderId) return disabledOptions('Please select Folder first.')
      const response = await zohoMailRequest(auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}/messages/view`, {
        query: { folderId, limit: 50 },
      })
      return {
        disabled: false,
        options: dataArray(response).map((message) => ({
          label: String(message.subject || message.summary || message.messageId),
          value: String(message.messageId),
        })),
      }
    },
  })
}

function fromAddress(params: { displayName: string; description?: string; required: boolean }) {
  return Property.Dropdown({
    auth: zohoMailAuth,
    displayName: params.displayName,
    description: params.description,
    refreshers: ['accountId'],
    required: params.required,
    options: async ({ auth, accountId }) => {
      if (!auth) return disabledOptions('Please connect your account first.')
      if (!accountId) return disabledOptions('Please select Account first.')
      const response = await zohoMailRequest(auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}`)
      const details = dataObject(response)
      const sendMailDetails = Array.isArray(details.sendMailDetails) ? details.sendMailDetails as JsonObject[] : []
      return {
        disabled: false,
        options: sendMailDetails
          .filter((account) => account.fromAddress)
          .map((account) => ({ label: String(account.fromAddress), value: String(account.fromAddress) })),
      }
    },
  })
}

function labelId(params: { displayName: string; description?: string; required: boolean }) {
  return Property.Dropdown({
    auth: zohoMailAuth,
    displayName: params.displayName,
    description: params.description,
    refreshers: ['accountId'],
    required: params.required,
    options: async ({ auth, accountId }) => {
      if (!auth) return disabledOptions('Please connect your account first.')
      if (!accountId) return disabledOptions('Please select Account first.')
      const response = await zohoMailRequest(auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}/labels`)
      return {
        disabled: false,
        options: dataArray(response).map((label) => ({
          label: String(label.displayName || label.labelName || label.labelId),
          value: String(label.labelId),
        })),
      }
    },
  })
}

function updateMessageAction(name: string, displayName: string, description: string, mode: string) {
  return createAction({
    auth: zohoMailAuth,
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      accountId: accountId({ displayName: 'Account', required: true }),
      folderId: folderId({ displayName: 'Folder', required: true }),
      messageId: messageId({ displayName: 'Message ID', description: 'The ID of the email message.', required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/updatemessage`, {
        body: { mode, messageId: [props.messageId] },
      })
    },
  })
}

async function uploadAttachment(auth: unknown, accountIdValue: unknown, fileValue: unknown, nameOverride?: unknown): Promise<unknown> {
  const defaultFilename = nameOverride ? String(nameOverride) : 'attachment'
  const resolved = await resolveFileInput(fileValue, { defaultFilename })
  const name = nameOverride ? String(nameOverride) : (resolved.filename || 'attachment')
  const form = new FormData()
  form.append('attach', new Blob([resolved.bytes], { type: resolved.mimeType }), name)
  return zohoMailRequest(auth, 'POST', `/accounts/${encodeURIComponent(String(accountIdValue))}/messages/attachments`, {
    query: { uploadType: 'multipart', isInline: false },
    rawBody: form,
  }).then((response) => (response as { data?: unknown }).data)
}

const listAccountsAction = createAction({
  auth: zohoMailAuth,
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'Lists all Zoho Mail accounts available to the authenticated user.',
  requireAuth: true,
  props: {},
  async run(context) {
    return zohoMailRequest(context.auth, 'GET', '/accounts')
  },
})

const getAccountAction = createAction({
  auth: zohoMailAuth,
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Retrieves account details, aliases, and send-from addresses.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}`)
  },
})

const listFoldersAction = createAction({
  auth: zohoMailAuth,
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'Lists all folders in a Zoho Mail account.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}/folders`)
  },
})

const createFolderAction = createAction({
  auth: zohoMailAuth,
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Creates a folder or subfolder in a Zoho Mail account.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderName: Property.ShortText({ displayName: 'Folder Name', required: true }),
    parentFolderId: folderId({ displayName: 'Parent Folder', required: false }),
    parentFolderPath: Property.ShortText({ displayName: 'Parent Folder Path', description: 'Optional path such as /Projects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'POST', `/accounts/${encodeURIComponent(String(props.accountId))}/folders`, {
      body: removeEmpty({
        folderName: props.folderName,
        parentFolderId: props.parentFolderId,
        parentFolderPath: props.parentFolderPath,
      }),
    })
  },
})

const listLabelsAction = createAction({
  auth: zohoMailAuth,
  name: 'list_labels',
  displayName: 'List Labels',
  description: 'Lists all labels in a Zoho Mail account.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
  },
  async run(context) {
    const { accountId } = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', `/accounts/${encodeURIComponent(String(accountId))}/labels`)
  },
})

const createLabelAction = createAction({
  auth: zohoMailAuth,
  name: 'create_label',
  displayName: 'Create Label',
  description: 'Creates a label in a Zoho Mail account.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: true }),
    color: Property.ShortText({ displayName: 'Color', description: 'Hex color such as #22c55e.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'POST', `/accounts/${encodeURIComponent(String(props.accountId))}/labels`, {
      body: removeEmpty({ displayName: props.displayName, color: props.color }),
    })
  },
})

const updateLabelAction = createAction({
  auth: zohoMailAuth,
  name: 'update_label',
  displayName: 'Update Label',
  description: 'Renames a label or changes its color.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    labelId: labelId({ displayName: 'Label', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    color: Property.ShortText({ displayName: 'Color', description: 'Hex color such as #22c55e.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/labels/${encodeURIComponent(String(props.labelId))}`, {
      body: removeEmpty({ displayName: props.displayName, color: props.color }),
    })
  },
})

const deleteLabelAction = createAction({
  auth: zohoMailAuth,
  name: 'delete_label',
  displayName: 'Delete Label',
  description: 'Deletes a label and removes it from emails.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    labelId: labelId({ displayName: 'Label', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'DELETE', `/accounts/${encodeURIComponent(String(props.accountId))}/labels/${encodeURIComponent(String(props.labelId))}`)
  },
})

const listEmailsAction = createAction({
  auth: zohoMailAuth,
  name: 'list_emails',
  displayName: 'List Emails',
  description: 'Lists emails using folder, status, flag, label, thread, attachment, and sort filters.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: false }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 200.', required: false, defaultValue: 10 }),
    status: Property.StaticDropdown({
      displayName: 'Read Status',
      required: false,
      defaultValue: 'all',
      options: { options: [{ label: 'All', value: 'all' }, { label: 'Read', value: 'read' }, { label: 'Unread', value: 'unread' }] },
    }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'date',
      options: { options: [{ label: 'Date', value: 'date' }, { label: 'Message ID', value: 'messageId' }, { label: 'Size', value: 'size' }] },
    }),
    sortorder: Property.Checkbox({ displayName: 'Sort Ascending', required: false, defaultValue: false }),
    includeto: Property.Checkbox({ displayName: 'Include To Details', required: false, defaultValue: false }),
    includesent: Property.Checkbox({ displayName: 'Include Sent Emails', required: false, defaultValue: false }),
    includearchive: Property.Checkbox({ displayName: 'Include Archived Emails', required: false, defaultValue: false }),
    attachedMails: Property.Checkbox({ displayName: 'Only Emails with Attachments', required: false, defaultValue: false }),
    flaggedMails: Property.Checkbox({ displayName: 'Only Flagged Emails', required: false, defaultValue: false }),
    labelid: Property.ShortText({ displayName: 'Label ID', required: false }),
    threadId: Property.ShortText({ displayName: 'Thread ID', required: false }),
    flagid: Property.Number({ displayName: 'Flag ID', description: '0 none, 1 info, 2 important, 3 followup.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', `/accounts/${encodeURIComponent(String(props.accountId))}/messages/view`, {
      query: removeEmpty({
        folderId: props.folderId,
        start: props.start,
        limit: props.limit,
        status: props.status,
        sortBy: props.sortBy,
        sortorder: props.sortorder,
        includeto: props.includeto,
        includesent: props.includesent,
        includearchive: props.includearchive,
        attachedMails: props.attachedMails,
        flaggedMails: props.flaggedMails,
        labelid: props.labelid,
        threadId: props.threadId,
        flagid: props.flagid,
      }),
    })
  },
})

const searchEmailsAction = createAction({
  auth: zohoMailAuth,
  name: 'search_emails',
  displayName: 'Search Emails',
  description: 'Searches emails with Zoho Mail search syntax and pagination.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    searchKey: Property.ShortText({ displayName: 'Search Key', description: 'Zoho Mail search syntax, e.g. newMails or from:person@example.com.', required: true }),
    receivedTime: Property.Number({ displayName: 'Received Before', description: 'Unix timestamp in milliseconds.', required: false }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 200.', required: false, defaultValue: 10 }),
    includeto: Property.Checkbox({ displayName: 'Include To Details', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', `/accounts/${encodeURIComponent(String(props.accountId))}/messages/search`, {
      query: removeEmpty({
        searchKey: props.searchKey,
        receivedTime: props.receivedTime,
        start: props.start,
        limit: props.limit,
        includeto: props.includeto,
      }),
    })
  },
})

const getEmailContentAction = createAction({
  auth: zohoMailAuth,
  name: 'get_email_content',
  displayName: 'Get Email Content',
  description: 'Retrieves the HTML or plain content for a specific email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    includeBlockContent: Property.Checkbox({ displayName: 'Include Block Content', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', mailResourcePath(props.accountId, props.folderId, props.messageId, '/content'), {
      query: { includeBlockContent: props.includeBlockContent ?? true },
    })
  },
})

const getEmailHeadersAction = createAction({
  auth: zohoMailAuth,
  name: 'get_email_headers',
  displayName: 'Get Email Headers',
  description: 'Retrieves headers for a specific email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', mailResourcePath(props.accountId, props.folderId, props.messageId, '/header'))
  },
})

const getAttachmentInfoAction = createAction({
  auth: zohoMailAuth,
  name: 'get_attachment_info',
  displayName: 'Get Attachment Info',
  description: 'Lists regular and inline attachments for a specific email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    includeInline: Property.Checkbox({ displayName: 'Include Inline Attachments', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'GET', mailResourcePath(props.accountId, props.folderId, props.messageId, '/attachmentinfo'), {
      query: { includeInline: props.includeInline ?? true },
    })
  },
})

const downloadAttachmentAction = createAction({
  auth: zohoMailAuth,
  name: 'download_attachment',
  displayName: 'Download Attachment',
  description: 'Downloads an email attachment as base64 so it can be saved with Storage or passed to another action.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    attachmentId: Property.ShortText({ displayName: 'Attachment ID', description: 'From get_attachment_info.', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', description: 'Used in the storageWriteInput helper path.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const { bytes, contentType } = await zohoMailBinaryRequest(
      context.auth,
      `${mailResourcePath(props.accountId, props.folderId, props.messageId, '/attachments')}/${encodeURIComponent(String(props.attachmentId))}`,
    )
    const fileName = safeFileName(props.fileName, `attachment-${String(props.attachmentId)}.bin`)
    const base64 = bytesToBase64(bytes)
    return {
      fileName,
      contentType,
      size: bytes.byteLength,
      base64,
      contentEncoding: 'base64',
      attachmentId: String(props.attachmentId),
      storageWriteInput: {
        path: `zoho-mail/${String(props.messageId)}/${fileName}`,
        content: base64,
        contentType,
        contentEncoding: 'base64',
      },
    }
  },
})

const downloadInlineImageAction = createAction({
  auth: zohoMailAuth,
  name: 'download_inline_image',
  displayName: 'Download Inline Image',
  description: 'Downloads an inline image from an email as base64 so it can be saved with Storage.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    contentId: Property.ShortText({ displayName: 'Content ID', description: 'Inline content ID from get_attachment_info.', required: true }),
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fileName = safeFileName(props.fileName)
    const { bytes, contentType } = await zohoMailBinaryRequest(
      context.auth,
      mailResourcePath(props.accountId, props.folderId, props.messageId, '/inline'),
      { contentId: props.contentId, fileName },
    )
    const base64 = bytesToBase64(bytes)
    return {
      fileName,
      contentType,
      size: bytes.byteLength,
      base64,
      contentEncoding: 'base64',
      contentId: String(props.contentId),
      storageWriteInput: {
        path: `zoho-mail/${String(props.messageId)}/${fileName}`,
        content: base64,
        contentType,
        contentEncoding: 'base64',
      },
    }
  },
})

const getEmailDetailsAction = createAction({
  auth: zohoMailAuth,
  name: 'get_email_details',
  displayName: 'Get Email Details',
  description: 'Retrieves content, metadata, and attachment information for a specific email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', description: 'The ID of the email message to retrieve.', required: true }),
  },
  async run(context) {
    const { accountId, folderId, messageId } = context.propsValue as JsonObject
    const account = encodeURIComponent(String(accountId))
    const folder = encodeURIComponent(String(folderId))
    const message = encodeURIComponent(String(messageId))
    const [metadata, content, attachmentInfo] = await Promise.all([
      zohoMailRequest(context.auth, 'GET', `/accounts/${account}/folders/${folder}/messages/${message}/details`),
      zohoMailRequest(context.auth, 'GET', `/accounts/${account}/folders/${folder}/messages/${message}/content`, {
        query: { includeBlockContent: true },
      }),
      zohoMailRequest(context.auth, 'GET', `/accounts/${account}/folders/${folder}/messages/${message}/attachmentinfo`, {
        query: { includeInline: true },
      }).catch((error) => ({ skipped: true, error: error instanceof Error ? error.message : String(error) })),
    ])
    return {
      ...dataObject(metadata),
      content: dataObject(content).content,
      attachmentInfo: dataObject(attachmentInfo),
      id: String(messageId),
    }
  },
})

const markEmailAsReadAction = updateMessageAction('mark_email_as_read', 'Mark Email as Read', 'Marks an email as read.', 'markAsRead')
const markEmailAsUnreadAction = updateMessageAction('mark_email_as_unread', 'Mark Email as Unread', 'Marks an email as unread.', 'markAsUnread')
const archiveEmailAction = updateMessageAction('archive_email', 'Archive Email', 'Archives an email.', 'archiveMails')
const unarchiveEmailAction = updateMessageAction('unarchive_email', 'Unarchive Email', 'Unarchives an email.', 'unArchiveMails')

const flagEmailAction = createAction({
  auth: zohoMailAuth,
  name: 'flag_email',
  displayName: 'Flag Email',
  description: 'Sets or clears an info, important, or follow-up flag on an email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    flagid: Property.StaticDropdown({
      displayName: 'Flag',
      required: true,
      options: {
        options: [
          { label: 'Info', value: 'info' },
          { label: 'Important', value: 'important' },
          { label: 'Follow-up', value: 'followup' },
          { label: 'Clear Flag', value: 'flag_not_set' },
        ],
      },
    }),
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/updatemessage`, {
      body: {
        mode: 'setFlag',
        messageId: [props.messageId],
        flagid: props.flagid,
        isFolderSpecific: true,
        folderId: props.folderId,
        isArchive: props.includeArchived ?? false,
      },
    })
  },
})

const applyLabelAction = createAction({
  auth: zohoMailAuth,
  name: 'apply_label',
  displayName: 'Apply Label',
  description: 'Applies a label to an email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    labelId: labelId({ displayName: 'Label', required: true }),
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/updatemessage`, {
      body: {
        mode: 'applyLabel',
        messageId: [props.messageId],
        labelId: [props.labelId],
        isFolderSpecific: true,
        folderId: props.folderId,
        isArchive: props.includeArchived ?? false,
      },
    })
  },
})

const removeLabelAction = createAction({
  auth: zohoMailAuth,
  name: 'remove_label',
  displayName: 'Remove Label',
  description: 'Removes a label from an email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
    labelId: labelId({ displayName: 'Label', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/updatemessage`, {
      body: {
        mode: 'removeLabel',
        messageId: [props.messageId],
        labelId: [props.labelId],
        isFolderSpecific: true,
        folderId: props.folderId,
      },
    })
  },
})

const removeAllLabelsAction = createAction({
  auth: zohoMailAuth,
  name: 'remove_all_labels',
  displayName: 'Remove All Labels',
  description: 'Removes every label from an email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/updatemessage`, {
      body: {
        mode: 'removeAllLabels',
        messageId: [props.messageId],
        isFolderSpecific: true,
        folderId: props.folderId,
      },
    })
  },
})

const markEmailAsSpamAction = updateMessageAction('mark_email_as_spam', 'Mark Email as Spam', 'Moves an email to spam.', 'moveToSpam')
const markEmailAsNotSpamAction = updateMessageAction('mark_email_as_not_spam', 'Mark Email as Not Spam', 'Marks a spam email as not spam.', 'markNotSpam')

const moveEmailAction = createAction({
  auth: zohoMailAuth,
  name: 'move_email',
  displayName: 'Move Email to Folder',
  description: 'Moves an email to a different folder.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Current Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', description: 'The ID of the email message to move.', required: true }),
    destfolderId: folderId({ displayName: 'Destination Folder', description: 'Select the folder to move the email to.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'PUT', `/accounts/${encodeURIComponent(String(props.accountId))}/updatemessage`, {
      body: {
        mode: 'moveMessage',
        destfolderId: props.destfolderId,
        messageId: [props.messageId],
        isFolderSpecific: true,
        folderId: props.folderId,
      },
    })
  },
})

const deleteEmailAction = createAction({
  auth: zohoMailAuth,
  name: 'delete_email',
  displayName: 'Delete Email',
  description: 'Deletes an email. By default the email is moved to trash; enable expunge for permanent deletion.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', required: true }),
    messageId: messageId({ displayName: 'Message ID', description: 'The ID of the email message to delete.', required: true }),
    expunge: Property.Checkbox({ displayName: 'Delete Permanently', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return zohoMailRequest(context.auth, 'DELETE', mailResourcePath(props.accountId, props.folderId, props.messageId, ''), {
      query: { expunge: props.expunge ?? false },
    })
  },
})

const uploadAttachmentAction = createAction({
  auth: zohoMailAuth,
  name: 'upload_attachment',
  displayName: 'Upload Attachment',
  description: 'Uploads a file to Zoho Mail file store so it can be attached to a message.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    attachment: Property.File({ displayName: 'Attachment', required: true }),
    attachmentName: Property.ShortText({ displayName: 'Attachment Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadAttachment(context.auth, props.accountId, props.attachment, props.attachmentName)
  },
})

const sendEmailAction = createAction({
  auth: zohoMailAuth,
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Sends an email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    fromAddress: fromAddress({ displayName: 'From Email Address', required: true }),
    toAddress: Property.ShortText({ displayName: 'To Email Address', description: "Recipient's email address.", required: true }),
    subject: Property.LongText({ displayName: 'Subject', required: true }),
    mailFormat: Property.StaticDropdown({
      displayName: 'Mail Format',
      required: true,
      options: { options: [{ label: 'HTML', value: 'html' }, { label: 'Plain Text', value: 'plaintext' }] },
      defaultValue: 'html',
    }),
    content: Property.LongText({ displayName: 'Content', description: 'HTML or plain text content of the email.', required: true }),
    ccAddress: Property.ShortText({ displayName: 'CC Email Address', description: "CC recipient's email address.", required: false }),
    bccAddress: Property.ShortText({ displayName: 'BCC Email Address', description: "BCC recipient's email address.", required: false }),
    askReceipt: Property.StaticDropdown({
      displayName: 'Ask for Read Receipt',
      required: false,
      options: { options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
    }),
    attachment: Property.File({ displayName: 'Attachment', required: false }),
    attachmentName: Property.ShortText({ displayName: 'Attachment Name', description: 'In case you want to change the name of the attachment.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const requestBody = removeEmpty({
      fromAddress: props.fromAddress,
      toAddress: props.toAddress,
      ccAddress: props.ccAddress,
      bccAddress: props.bccAddress,
      subject: props.subject,
      content: props.content,
      mailFormat: props.mailFormat || 'html',
      askReceipt: props.askReceipt,
    })
    if (props.attachment) {
      requestBody.attachments = await uploadAttachment(context.auth, props.accountId, props.attachment, props.attachmentName)
    }
    return zohoMailRequest(context.auth, 'POST', `/accounts/${encodeURIComponent(String(props.accountId))}/messages`, {
      body: requestBody,
    })
  },
})

const replyEmailAction = createAction({
  auth: zohoMailAuth,
  name: 'reply_email',
  displayName: 'Reply to Email',
  description: 'Sends a reply to an existing email.',
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({ displayName: 'Folder', description: 'Used only to select the message.', required: true }),
    messageId: messageId({ displayName: 'Message ID', description: 'The ID of the email message to reply to.', required: true }),
    fromAddress: fromAddress({ displayName: 'From Email Address', required: true }),
    toAddress: Property.ShortText({ displayName: 'To Email Address', required: true }),
    subject: Property.LongText({ displayName: 'Subject', required: true }),
    mailFormat: Property.StaticDropdown({
      displayName: 'Mail Format',
      required: true,
      options: { options: [{ label: 'HTML', value: 'html' }, { label: 'Plain Text', value: 'plaintext' }] },
      defaultValue: 'html',
    }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    ccAddress: Property.ShortText({ displayName: 'CC Email Address', required: false }),
    bccAddress: Property.ShortText({ displayName: 'BCC Email Address', required: false }),
    askReceipt: Property.StaticDropdown({
      displayName: 'Ask for Read Receipt',
      required: false,
      options: { options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
    }),
    attachment: Property.File({ displayName: 'Attachment', required: false }),
    attachmentName: Property.ShortText({ displayName: 'Attachment Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const requestBody = removeEmpty({
      fromAddress: props.fromAddress,
      toAddress: props.toAddress,
      ccAddress: props.ccAddress,
      bccAddress: props.bccAddress,
      subject: props.subject,
      content: props.content,
      mailFormat: props.mailFormat || 'html',
      askReceipt: props.askReceipt,
      action: 'reply',
    })
    if (props.attachment) {
      requestBody.attachments = await uploadAttachment(context.auth, props.accountId, props.attachment, props.attachmentName)
    }
    return zohoMailRequest(context.auth, 'POST', `/accounts/${encodeURIComponent(String(props.accountId))}/messages/${encodeURIComponent(String(props.messageId))}`, {
      body: requestBody,
    })
  },
})

const customApiCall = createAction({
  auth: zohoMailAuth,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom request to the Zoho Mail API.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL or Path', description: 'Zoho Mail API path such as /accounts, or a full Zoho Mail API URL.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((value) => ({ label: value, value })) },
    }),
    headers: Property.Object({ displayName: 'Headers', description: 'Authorization is injected automatically.', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'none',
      options: { options: [{ label: 'None', value: 'none' }, { label: 'JSON', value: 'json' }, { label: 'Raw', value: 'raw' }] },
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || 'GET')
    const headers = { ...((props.headers as Record<string, string> | undefined) ?? {}) }
    const bodyType = String(props.body_type || 'none')
    const rawBody = bodyType === 'raw' && !['GET', 'HEAD'].includes(method)
      ? String(props.body ?? '')
      : undefined
    const body = bodyType === 'json' ? parseJsonValue(props.body, {}) : undefined
    try {
      const response = await zohoMailRequest(context.auth, method, String(props.url), {
        query: props.queryParams as Record<string, unknown> | undefined,
        headers,
        body,
        rawBody,
      })
      return response
    } catch (error) {
      if (props.failsafe) return { error: error instanceof Error ? error.message : String(error) }
      throw error
    }
  },
})

const newEmailReceivedTrigger = createTrigger({
  auth: zohoMailAuth,
  name: 'new_email_received',
  displayName: 'New Email Received',
  description: 'Triggers when a new email is received in a specified folder.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: accountId({ displayName: 'Account', required: true }),
    folderId: folderId({
      displayName: 'Folder',
      description: 'Select the folder to watch. If empty, watches the default message view.',
      required: false,
    }),
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async test(context) {
    return pollMessages(context, 0)
  },
  async run(context) {
    return pollMessages(context)
  },
  sampleData: {},
})

async function pollMessages(context: any, since?: number): Promise<JsonObject[]> {
  const props = context.propsValue as JsonObject
  const lastPoll = since ?? Number(await context.store.get('lastPoll') ?? 0)
  const account = encodeURIComponent(String(props.accountId))
  let start = 1
  let hasMore = true
  const allMessages: JsonObject[] = []
  while (hasMore) {
    const response = await zohoMailRequest(context.auth, 'GET', `/accounts/${account}/messages/view`, {
      query: removeEmpty({
        start,
        limit: lastPoll === 0 ? 10 : 200,
        folderId: props.folderId,
      }),
    })
    const messages = dataArray(response)
    if (messages.length === 0) break
    for (const message of messages) {
      const receivedTime = Number(message.receivedTime)
      if (lastPoll > 0 && receivedTime <= lastPoll) {
        hasMore = false
        break
      }
      allMessages.push(message)
    }
    if (lastPoll === 0 || !hasMore) break
    start += messages.length
  }
  if (since === undefined) await context.store.put('lastPoll', Date.now())
  return allMessages
}

export const zohoMail = createPiece({
  displayName: 'Zoho Mail',
  description: 'Zoho Mail is a business email service for sending, reading, and organizing email.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/zoho-mail.png',
  authors: ['weavz'],
  categories: [PieceCategory.COMMUNICATION],
  auth: zohoMailAuth,
  actions: [
    listAccountsAction,
    getAccountAction,
    listFoldersAction,
    createFolderAction,
    listLabelsAction,
    createLabelAction,
    updateLabelAction,
    deleteLabelAction,
    listEmailsAction,
    searchEmailsAction,
    getEmailContentAction,
    getEmailHeadersAction,
    getAttachmentInfoAction,
    downloadAttachmentAction,
    downloadInlineImageAction,
    getEmailDetailsAction,
    markEmailAsReadAction,
    markEmailAsUnreadAction,
    archiveEmailAction,
    unarchiveEmailAction,
    flagEmailAction,
    applyLabelAction,
    removeLabelAction,
    removeAllLabelsAction,
    markEmailAsSpamAction,
    markEmailAsNotSpamAction,
    moveEmailAction,
    deleteEmailAction,
    uploadAttachmentAction,
    sendEmailAction,
    replyEmailAction,
    customApiCall,
  ],
  triggers: [newEmailReceivedTrigger],
})
