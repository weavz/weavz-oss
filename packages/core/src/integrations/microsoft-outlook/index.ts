import { createPiece, PieceAuth, createAction, createTrigger, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://graph.microsoft.com/v1.0'

async function graphRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (method === 'DELETE' && response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Microsoft Graph API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List email messages in a folder',
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Leave empty for Inbox', required: false }),
    top: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    filter: Property.ShortText({ displayName: 'OData Filter', required: false }),
    select: Property.ShortText({ displayName: 'Select Fields', description: 'Comma-separated fields', required: false }),
  },
  async run(context) {
    const { folderId, top, filter, select } = context.propsValue as any
    const basePath = folderId ? `/me/mailFolders/${folderId}/messages` : '/me/messages'
    const params = new URLSearchParams()
    params.set('$orderby', 'receivedDateTime desc')
    if (top) params.set('$top', String(top))
    if (filter) params.set('$filter', filter)
    if (select) params.set('$select', select)
    return graphRequest((context.auth as any).access_token, `${basePath}?${params}`)
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get a specific email message by ID',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    select: Property.ShortText({ displayName: 'Select Fields', description: 'Comma-separated fields', required: false }),
  },
  async run(context) {
    const { messageId, select } = context.propsValue as any
    const params = select ? `?$select=${select}` : ''
    return graphRequest((context.auth as any).access_token, `/me/messages/${messageId}${params}`)
  },
})

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email message',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', description: 'Comma-separated email addresses', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type', required: false, defaultValue: 'Text',
      options: { options: [
        { label: 'Plain Text', value: 'Text' },
        { label: 'HTML', value: 'HTML' },
      ]},
    }),
    cc: Property.ShortText({ displayName: 'CC', description: 'Comma-separated email addresses', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', description: 'Comma-separated email addresses', required: false }),
    importance: Property.StaticDropdown({
      displayName: 'Importance', required: false, defaultValue: 'normal',
      options: { options: [
        { label: 'Low', value: 'low' },
        { label: 'Normal', value: 'normal' },
        { label: 'High', value: 'high' },
      ]},
    }),
  },
  async run(context) {
    const { to, subject, body, contentType, cc, bcc, importance } = context.propsValue as any
    const toRecipients = to.split(',').map((e: string) => ({ emailAddress: { address: e.trim() } }))
    const message: Record<string, unknown> = {
      subject,
      body: { contentType: contentType || 'Text', content: body },
      toRecipients,
    }
    if (cc) message.ccRecipients = cc.split(',').map((e: string) => ({ emailAddress: { address: e.trim() } }))
    if (bcc) message.bccRecipients = bcc.split(',').map((e: string) => ({ emailAddress: { address: e.trim() } }))
    if (importance) message.importance = importance
    return graphRequest((context.auth as any).access_token, '/me/sendMail', 'POST', { message, saveToSentItems: true })
  },
})

const replyToEmailAction = createAction({
  name: 'reply_to_email',
  displayName: 'Reply to Email',
  description: 'Reply to an email message',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    comment: Property.LongText({ displayName: 'Reply Message', required: true }),
  },
  async run(context) {
    const { messageId, comment } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/me/messages/${messageId}/reply`, 'POST', { comment })
  },
})

const forwardEmailAction = createAction({
  name: 'forward_email',
  displayName: 'Forward Email',
  description: 'Forward an email message',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Comma-separated email addresses', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
  },
  async run(context) {
    const { messageId, to, comment } = context.propsValue as any
    const toRecipients = to.split(',').map((e: string) => ({ emailAddress: { address: e.trim() } }))
    const body: Record<string, unknown> = { toRecipients }
    if (comment) body.comment = comment
    return graphRequest((context.auth as any).access_token, `/me/messages/${messageId}/forward`, 'POST', body)
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List mail folders',
  requireAuth: true,
  props: {},
  async run(context) {
    return graphRequest((context.auth as any).access_token, '/me/mailFolders?$top=100')
  },
})

const createDraftAction = createAction({
  name: 'create_draft',
  displayName: 'Create Draft',
  description: 'Create a draft email message',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', description: 'Comma-separated email addresses', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type', required: false, defaultValue: 'Text',
      options: { options: [
        { label: 'Plain Text', value: 'Text' },
        { label: 'HTML', value: 'HTML' },
      ]},
    }),
  },
  async run(context) {
    const { to, subject, body, contentType } = context.propsValue as any
    const toRecipients = to.split(',').map((e: string) => ({ emailAddress: { address: e.trim() } }))
    return graphRequest((context.auth as any).access_token, '/me/messages', 'POST', {
      subject,
      body: { contentType: contentType || 'Text', content: body },
      toRecipients,
    })
  },
})

const moveMessageAction = createAction({
  name: 'move_message',
  displayName: 'Move Message',
  description: 'Move an email message to a different folder',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    destinationId: Property.ShortText({ displayName: 'Destination Folder ID', required: true }),
  },
  async run(context) {
    const { messageId, destinationId } = context.propsValue as any
    return graphRequest((context.auth as any).access_token, `/me/messages/${messageId}/move`, 'POST', { destinationId })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Microsoft Graph API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = (context.auth as any).access_token
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

// --- Triggers ---

const newEmailTrigger = createTrigger({
  name: 'new_email',
  displayName: 'New Email',
  description: 'Triggers when a new email is received',
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Leave empty for Inbox', required: false }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'msg-1', subject: 'Hello', from: { emailAddress: { address: 'sender@example.com' } }, receivedDateTime: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', JSON.stringify({ lastCheck: new Date().toISOString() }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { folderId } = context.propsValue as any
    const stored = await context.store.get('lastPoll')
    const { lastCheck } = stored ? JSON.parse(stored as string) : { lastCheck: new Date(0).toISOString() }
    const basePath = folderId ? `/me/mailFolders/${folderId}/messages` : '/me/messages'
    const filter = `receivedDateTime ge ${lastCheck}`
    const result = await graphRequest(token, `${basePath}?$orderby=receivedDateTime desc&$top=50&$filter=${encodeURIComponent(filter)}`)
    await context.store.put('lastPoll', JSON.stringify({ lastCheck: new Date().toISOString() }))
    return (result.value || []).map((m: Record<string, unknown>) => ({ ...m, _triggerEvent: 'new_email' }))
  },
})

const emailMovedTrigger = createTrigger({
  name: 'email_moved',
  displayName: 'Email Moved',
  description: 'Triggers when an email is moved to a specific folder',
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'The folder to monitor', required: true }),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'msg-1', subject: 'Moved Email', parentFolderId: 'folder-1', receivedDateTime: '2024-01-01T00:00:00Z' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const { folderId } = context.propsValue as any
    const result = await graphRequest(token, `/me/mailFolders/${folderId}/messages?$top=50&$select=id`)
    const ids = (result.value || []).map((m: any) => m.id)
    await context.store.put('lastPoll', JSON.stringify({ knownIds: ids }))
  },
  async onDisable() {},
  async run(context) {
    const token = (context.auth as any).access_token
    const { folderId } = context.propsValue as any
    const stored = await context.store.get('lastPoll')
    const { knownIds } = stored ? JSON.parse(stored as string) : { knownIds: [] }
    const result = await graphRequest(token, `/me/mailFolders/${folderId}/messages?$top=50&$orderby=receivedDateTime desc`)
    const messages = result.value || []
    const currentIds = messages.map((m: any) => m.id)
    const newMessages = messages.filter((m: any) => !knownIds.includes(m.id))
    await context.store.put('lastPoll', JSON.stringify({ knownIds: currentIds }))
    return newMessages.map((m: Record<string, unknown>) => ({ ...m, _triggerEvent: 'email_moved' }))
  },
})

// --- Piece ---

export const microsoftOutlook = createPiece({
  displayName: 'Microsoft Outlook',
  description: 'Email, calendar, and contacts management',
  logoUrl: 'https://weavz.io/integrations/microsoft-outlook.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Microsoft Outlook OAuth2',
    required: true,
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: ['Mail.ReadWrite', 'Mail.Send', 'User.Read'],
  }),
  actions: [
    listMessagesAction, getMessageAction, sendEmailAction, replyToEmailAction,
    forwardEmailAction, listFoldersAction, createDraftAction, moveMessageAction,
    customApiCallAction,
  ],
  triggers: [newEmailTrigger, emailMovedTrigger],
})
