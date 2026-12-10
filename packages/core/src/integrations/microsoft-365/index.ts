import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

type GraphAuthShape = {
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

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'
const GRAPH_HOST = 'graph.microsoft.com'
const CUSTOM_API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
const RETRYABLE_METHODS = new Set(['GET', 'HEAD', 'DELETE'])

const microsoft365Auth = PieceAuth.OAuth2({
  displayName: 'Microsoft 365 OAuth2',
  required: true,
  authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  scope: [
    'offline_access',
    'User.Read',
    'User.ReadBasic.All',
    'Mail.ReadWrite',
    'Mail.Send',
    'MailboxSettings.Read',
    'Calendars.ReadWrite',
    'Contacts.ReadWrite',
    'Files.ReadWrite.All',
    'Sites.ReadWrite.All',
    'Channel.ReadBasic.All',
    'ChannelMessage.Read.All',
    'ChannelMessage.Send',
    'Chat.ReadWrite',
    'Team.ReadBasic.All',
    'Group.Read.All',
    'Tasks.ReadWrite',
    'Notes.ReadWrite.All',
  ],
})

function graphToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as GraphAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Microsoft Graph access token is missing.')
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

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) query.set(key, value.map(item => String(item)).join(','))
    else query.set(key, String(value))
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function graphUrl(path: string, queryParams?: JsonObject): URL {
  const relativePath = path.startsWith('/') ? path : `/${path}`
  const normalized = path.startsWith('http')
    ? path
    : relativePath.startsWith('/v1.0/') || relativePath.startsWith('/beta/')
      ? `https://${GRAPH_HOST}${relativePath}`
      : `${GRAPH_BASE}${relativePath}`
  const url = new URL(normalized)
  if (url.hostname !== GRAPH_HOST) throw new Error('Microsoft Graph calls must target graph.microsoft.com.')
  if (!url.pathname.startsWith('/v1.0/') && url.pathname !== '/v1.0' && !url.pathname.startsWith('/beta/') && url.pathname !== '/beta') {
    throw new Error('Microsoft Graph path must start with /v1.0, /beta, or be relative to /v1.0.')
  }
  const queryPath = appendQuery(`${url.pathname}${url.search}`, queryParams)
  return new URL(`${url.origin}${queryPath}`)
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

async function graphRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
  queryParams?: JsonObject,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  const normalizedMethod = method.toUpperCase()
  const hasBody = body !== undefined && !['GET', 'HEAD'].includes(normalizedMethod)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(graphUrl(path, queryParams).toString(), {
      method: normalizedMethod,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      },
      ...(hasBody ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    })
    const data = await readBody(response)
    if (response.ok) return data
    if (
      attempt < 2
      && RETRYABLE_METHODS.has(normalizedMethod)
      && [429, 503, 504].includes(response.status)
    ) {
      await wait(retryAfterMs(response, attempt))
      continue
    }
    throw new Error(`Microsoft Graph API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  throw new Error('Microsoft Graph API request failed after retries.')
}

function tokenFromContext(context: { auth: unknown }): string {
  return graphToken(context.auth)
}

function createGraphGetAction(name: string, displayName: string, description: string, props: any, path: (props: JsonObject) => string, queryMap: Record<string, string> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as unknown as JsonObject
      const query: JsonObject = {}
      for (const [propName, queryName] of Object.entries(queryMap)) {
        if (hasValue(values[propName])) query[queryName] = values[propName]
      }
      return graphRequest(tokenFromContext(context), path(values), 'GET', undefined, query)
    },
  })
}

function recipientList(value: string): Array<{ emailAddress: { address: string } }> {
  return value.split(',').map(address => address.trim()).filter(Boolean).map(address => ({ emailAddress: { address } }))
}

const getMeAction = createGraphGetAction('get_me', 'Get Me', 'Get the authenticated Microsoft Graph user.', {}, () => '/me')

const listUsersAction = createGraphGetAction(
  'list_users',
  'List Users',
  'List users in the tenant.',
  {
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  () => '/users',
  { top: '$top', filter: '$filter', select: '$select' },
)

const getUserAction = createGraphGetAction(
  'get_user',
  'Get User',
  'Get a Microsoft Graph user.',
  { userId: Property.ShortText({ displayName: 'User ID or UPN', required: true }) },
  props => `/users/${encodeSegment(String(props.userId))}`,
)

const listGroupsAction = createGraphGetAction(
  'list_groups',
  'List Groups',
  'List Microsoft 365 groups.',
  {
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
  },
  () => '/groups',
  { top: '$top', filter: '$filter' },
)

const listMessagesAction = createGraphGetAction(
  'list_messages',
  'List Messages',
  'List Outlook messages for the signed-in user.',
  {
    folderId: Property.ShortText({ displayName: 'Mail Folder ID', required: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 10 }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  props => props.folderId ? `/me/mailFolders/${encodeSegment(String(props.folderId))}/messages` : '/me/messages',
  { top: '$top', filter: '$filter', select: '$select' },
)

const getMessageAction = createGraphGetAction(
  'get_message',
  'Get Message',
  'Get an Outlook message.',
  { messageId: Property.ShortText({ displayName: 'Message ID', required: true }) },
  props => `/me/messages/${encodeSegment(String(props.messageId))}`,
)

const sendMailAction = createAction({
  name: 'send_mail',
  displayName: 'Send Mail',
  description: 'Send an email through Outlook.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: false,
      defaultValue: 'Text',
      options: { options: [{ label: 'Text', value: 'Text' }, { label: 'HTML', value: 'HTML' }] },
    }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { to: string; subject: string; body: string; contentType?: string; cc?: string }
    const message: JsonObject = {
      subject: props.subject,
      body: { contentType: props.contentType || 'Text', content: props.body },
      toRecipients: recipientList(props.to),
    }
    if (props.cc) message.ccRecipients = recipientList(props.cc)
    return graphRequest(tokenFromContext(context), '/me/sendMail', 'POST', { message, saveToSentItems: true })
  },
})

const listCalendarEventsAction = createGraphGetAction(
  'list_calendar_events',
  'List Calendar Events',
  'List calendar events for the signed-in user.',
  {
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    orderby: Property.ShortText({ displayName: '$orderby', required: false }),
  },
  () => '/me/events',
  { top: '$top', filter: '$filter', orderby: '$orderby' },
)

const createCalendarEventAction = createAction({
  name: 'create_calendar_event',
  displayName: 'Create Calendar Event',
  description: 'Create a Microsoft 365 calendar event.',
  requireAuth: true,
  props: {
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    startDateTime: Property.ShortText({ displayName: 'Start DateTime', required: true }),
    endDateTime: Property.ShortText({ displayName: 'End DateTime', required: true }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
    attendees: Property.ShortText({ displayName: 'Attendees', description: 'Comma-separated email addresses.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subject: string; body?: string; startDateTime: string; endDateTime: string; timeZone?: string; attendees?: string }
    return graphRequest(tokenFromContext(context), '/me/events', 'POST', cleanBody({
      subject: props.subject,
      body: props.body ? { contentType: 'HTML', content: props.body } : undefined,
      start: { dateTime: props.startDateTime, timeZone: props.timeZone || 'UTC' },
      end: { dateTime: props.endDateTime, timeZone: props.timeZone || 'UTC' },
      attendees: props.attendees ? recipientList(props.attendees).map(recipient => ({ ...recipient, type: 'required' })) : undefined,
    }))
  },
})

const listContactsAction = createGraphGetAction(
  'list_contacts',
  'List Contacts',
  'List Outlook contacts for the signed-in user.',
  {
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
    filter: Property.ShortText({ displayName: '$filter', required: false }),
    select: Property.ShortText({ displayName: '$select', required: false }),
  },
  () => '/me/contacts',
  { top: '$top', filter: '$filter', select: '$select' },
)

const getContactAction = createGraphGetAction(
  'get_contact',
  'Get Contact',
  'Get an Outlook contact.',
  { contactId: Property.ShortText({ displayName: 'Contact ID', required: true }) },
  props => `/me/contacts/${encodeSegment(String(props.contactId))}`,
)

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create an Outlook contact.',
  requireAuth: true,
  props: {
    givenName: Property.ShortText({ displayName: 'Given Name', required: false }),
    surname: Property.ShortText({ displayName: 'Surname', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    businessPhones: Property.ShortText({ displayName: 'Business Phones', description: 'Comma-separated phone numbers.', required: false }),
    companyName: Property.ShortText({ displayName: 'Company Name', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { givenName?: string; surname?: string; email?: string; mobilePhone?: string; businessPhones?: string; companyName?: string }
    return graphRequest(tokenFromContext(context), '/me/contacts', 'POST', cleanBody({
      givenName: props.givenName,
      surname: props.surname,
      emailAddresses: props.email ? [{ address: props.email }] : undefined,
      mobilePhone: props.mobilePhone,
      businessPhones: props.businessPhones ? props.businessPhones.split(',').map(phone => phone.trim()).filter(Boolean) : undefined,
      companyName: props.companyName,
    }))
  },
})

const listDriveItemsAction = createGraphGetAction(
  'list_drive_items',
  'List Drive Items',
  'List OneDrive items under a folder path.',
  {
    path: Property.ShortText({ displayName: 'Folder Path', required: false }),
    top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
  },
  props => props.path ? `/me/drive/root:${String(props.path)}:/children` : '/me/drive/root/children',
  { top: '$top' },
)

const getDriveItemAction = createGraphGetAction(
  'get_drive_item',
  'Get Drive Item',
  'Get OneDrive or SharePoint drive item metadata.',
  {
    driveId: Property.ShortText({ displayName: 'Drive ID', required: false }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  props => props.driveId ? `/drives/${encodeSegment(String(props.driveId))}/items/${encodeSegment(String(props.itemId))}` : `/me/drive/items/${encodeSegment(String(props.itemId))}`,
)

const uploadDriveTextFileAction = createAction({
  name: 'upload_drive_text_file',
  displayName: 'Upload Drive Text File',
  description: 'Upload a small text file to OneDrive.',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    parentPath: Property.ShortText({ displayName: 'Parent Path', required: false }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'text/plain' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileName: string; parentPath?: string; content: string; contentType?: string }
    const path = props.parentPath ? `/me/drive/root:${props.parentPath}/${props.fileName}:/content` : `/me/drive/root:/${props.fileName}:/content`
    return graphRequest(tokenFromContext(context), path, 'PUT', props.content, undefined, { 'Content-Type': props.contentType || 'text/plain' })
  },
})

const driveDeltaAction = createGraphGetAction(
  'drive_delta',
  'Drive Delta',
  'Call OneDrive delta to retrieve changes and delta links.',
  {
    deltaUrl: Property.ShortText({ displayName: 'Existing Delta URL', required: false }),
  },
  props => props.deltaUrl ? String(props.deltaUrl) : '/me/drive/root/delta',
)

const listSitesAction = createGraphGetAction(
  'list_sites',
  'List Sites',
  'Search or list SharePoint sites.',
  { search: Property.ShortText({ displayName: 'Search', required: false }) },
  props => props.search ? '/sites' : '/sites/root',
  { search: 'search' },
)

const listSiteDrivesAction = createGraphGetAction(
  'list_site_drives',
  'List Site Drives',
  'List drives for a SharePoint site.',
  { siteId: Property.ShortText({ displayName: 'Site ID', required: true }) },
  props => `/sites/${encodeSegment(String(props.siteId))}/drives`,
)

const listTeamsAction = createGraphGetAction('list_teams', 'List Teams', 'List joined Microsoft Teams.', {}, () => '/me/joinedTeams')

const listTeamChannelsAction = createGraphGetAction(
  'list_team_channels',
  'List Team Channels',
  'List channels in a Microsoft Team.',
  { teamId: Property.ShortText({ displayName: 'Team ID', required: true }) },
  props => `/teams/${encodeSegment(String(props.teamId))}/channels`,
)

const sendChannelMessageAction = createAction({
  name: 'send_channel_message',
  displayName: 'Send Channel Message',
  description: 'Send a Microsoft Teams channel message.',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: true }),
    channelId: Property.ShortText({ displayName: 'Channel ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: false,
      defaultValue: 'html',
      options: { options: [{ label: 'HTML', value: 'html' }, { label: 'Text', value: 'text' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { teamId: string; channelId: string; message: string; contentType?: string }
    return graphRequest(tokenFromContext(context), `/teams/${encodeSegment(props.teamId)}/channels/${encodeSegment(props.channelId)}/messages`, 'POST', {
      body: { contentType: props.contentType || 'html', content: props.message },
    })
  },
})

const listChatsAction = createGraphGetAction('list_chats', 'List Chats', 'List chats for the signed-in user.', {}, () => '/me/chats')

const sendChatMessageAction = createAction({
  name: 'send_chat_message',
  displayName: 'Send Chat Message',
  description: 'Send a Microsoft Teams chat message.',
  requireAuth: true,
  props: {
    chatId: Property.ShortText({ displayName: 'Chat ID', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    contentType: Property.StaticDropdown({
      displayName: 'Content Type',
      required: false,
      defaultValue: 'html',
      options: { options: [{ label: 'HTML', value: 'html' }, { label: 'Text', value: 'text' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { chatId: string; message: string; contentType?: string }
    return graphRequest(tokenFromContext(context), `/chats/${encodeSegment(props.chatId)}/messages`, 'POST', {
      body: { contentType: props.contentType || 'html', content: props.message },
    })
  },
})

const listPlannerPlansAction = createGraphGetAction(
  'list_planner_plans',
  'List Planner Plans',
  'List Planner plans for a Microsoft 365 group.',
  { groupId: Property.ShortText({ displayName: 'Group ID', required: true }) },
  props => `/groups/${encodeSegment(String(props.groupId))}/planner/plans`,
)

const listPlannerTasksAction = createGraphGetAction(
  'list_planner_tasks',
  'List Planner Tasks',
  'List tasks in a Planner plan.',
  { planId: Property.ShortText({ displayName: 'Plan ID', required: true }) },
  props => `/planner/plans/${encodeSegment(String(props.planId))}/tasks`,
)

const createPlannerTaskAction = createAction({
  name: 'create_planner_task',
  displayName: 'Create Planner Task',
  description: 'Create a Planner task.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
    bucketId: Property.ShortText({ displayName: 'Bucket ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    assignments: Property.Json({ displayName: 'Assignments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { planId: string; bucketId: string; title: string; assignments?: JsonObject }
    return graphRequest(tokenFromContext(context), '/planner/tasks', 'POST', cleanBody({
      planId: props.planId,
      bucketId: props.bucketId,
      title: props.title,
      assignments: props.assignments,
    }))
  },
})

const listTodoListsAction = createGraphGetAction('list_todo_lists', 'List To Do Lists', 'List Microsoft To Do task lists.', {}, () => '/me/todo/lists')

const listTodoTasksAction = createGraphGetAction(
  'list_todo_tasks',
  'List To Do Tasks',
  'List tasks in a Microsoft To Do list.',
  { listId: Property.ShortText({ displayName: 'List ID', required: true }) },
  props => `/me/todo/lists/${encodeSegment(String(props.listId))}/tasks`,
)

const createTodoTaskAction = createAction({
  name: 'create_todo_task',
  displayName: 'Create To Do Task',
  description: 'Create a Microsoft To Do task.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    dueDateTime: Property.ShortText({ displayName: 'Due DateTime', required: false }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', required: false, defaultValue: 'UTC' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { listId: string; title: string; dueDateTime?: string; timeZone?: string }
    return graphRequest(tokenFromContext(context), `/me/todo/lists/${encodeSegment(props.listId)}/tasks`, 'POST', cleanBody({
      title: props.title,
      dueDateTime: props.dueDateTime ? { dateTime: props.dueDateTime, timeZone: props.timeZone || 'UTC' } : undefined,
    }))
  },
})

const listOneNoteNotebooksAction = createGraphGetAction('list_onenote_notebooks', 'List OneNote Notebooks', 'List OneNote notebooks.', {}, () => '/me/onenote/notebooks')

const listWorkbookWorksheetsAction = createGraphGetAction(
  'list_workbook_worksheets',
  'List Workbook Worksheets',
  'List worksheets in an Excel workbook stored in a drive.',
  {
    driveId: Property.ShortText({ displayName: 'Drive ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
  },
  props => `/drives/${encodeSegment(String(props.driveId))}/items/${encodeSegment(String(props.itemId))}/workbook/worksheets`,
)

const getWorkbookRangeAction = createGraphGetAction(
  'get_workbook_range',
  'Get Workbook Range',
  'Get an Excel workbook range.',
  {
    driveId: Property.ShortText({ displayName: 'Drive ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Workbook Item ID', required: true }),
    worksheetIdOrName: Property.ShortText({ displayName: 'Worksheet ID or Name', required: true }),
    address: Property.ShortText({ displayName: 'Range Address', required: true }),
  },
  props => `/drives/${encodeSegment(String(props.driveId))}/items/${encodeSegment(String(props.itemId))}/workbook/worksheets/${encodeSegment(String(props.worksheetIdOrName))}/range(address='${encodeURIComponent(String(props.address))}')`,
)

const listSubscriptionsAction = createGraphGetAction('list_subscriptions', 'List Subscriptions', 'List Microsoft Graph webhook subscriptions.', {}, () => '/subscriptions')

const createSubscriptionAction = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a Microsoft Graph change-notification subscription.',
  requireAuth: true,
  props: {
    changeType: Property.ShortText({ displayName: 'Change Type', required: true, defaultValue: 'created,updated' }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: true }),
    resource: Property.ShortText({ displayName: 'Resource', description: 'Example: /me/mailFolders/inbox/messages or /teams/{id}/channels/{id}/messages', required: true }),
    expirationDateTime: Property.ShortText({ displayName: 'Expiration DateTime', required: true }),
    clientState: Property.ShortText({ displayName: 'Client State', required: false }),
    lifecycleNotificationUrl: Property.ShortText({ displayName: 'Lifecycle Notification URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return graphRequest(tokenFromContext(context), '/subscriptions', 'POST', cleanBody({
      changeType: props.changeType,
      notificationUrl: props.notificationUrl,
      resource: props.resource,
      expirationDateTime: props.expirationDateTime,
      clientState: props.clientState,
      lifecycleNotificationUrl: props.lifecycleNotificationUrl,
    }))
  },
})

const updateSubscriptionAction = createAction({
  name: 'update_subscription',
  displayName: 'Update Subscription',
  description: 'Renew or update a Microsoft Graph subscription.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    expirationDateTime: Property.ShortText({ displayName: 'Expiration DateTime', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subscriptionId: string; expirationDateTime: string }
    return graphRequest(tokenFromContext(context), `/subscriptions/${encodeSegment(props.subscriptionId)}`, 'PATCH', {
      expirationDateTime: props.expirationDateTime,
    })
  },
})

const deleteSubscriptionAction = createAction({
  name: 'delete_subscription',
  displayName: 'Delete Subscription',
  description: 'Delete a Microsoft Graph subscription.',
  requireAuth: true,
  props: { subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }) },
  async run(context) {
    const props = context.propsValue as unknown as { subscriptionId: string }
    return graphRequest(tokenFromContext(context), `/subscriptions/${encodeSegment(props.subscriptionId)}`, 'DELETE')
  },
})

const getNextPageAction = createAction({
  name: 'get_next_page',
  displayName: 'Get Next Page',
  description: 'Fetch a Microsoft Graph @odata.nextLink URL returned by a previous list action.',
  requireAuth: true,
  props: {
    nextLink: Property.ShortText({ displayName: '@odata.nextLink', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { nextLink: string }
    return graphRequest(tokenFromContext(context), props.nextLink, 'GET')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Microsoft Graph API call.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative /v1.0 or /beta path, or relative path under /v1.0.', required: true }),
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
    const props = context.propsValue as unknown as { path: string; method: string; queryParams?: JsonObject; body?: unknown; failsafe?: boolean }
    const method = String(props.method || 'GET').toUpperCase()
    if (!CUSTOM_API_METHODS.includes(method as typeof CUSTOM_API_METHODS[number])) throw new Error(`Unsupported Microsoft Graph HTTP method: ${method}`)
    const path = props.path.startsWith('/v1.0/') || props.path.startsWith('/beta/') ? props.path : props.path.startsWith('/') ? props.path : `/${props.path}`
    try {
      return await graphRequest(tokenFromContext(context), path, method, props.body, props.queryParams)
    } catch (error) {
      if (props.failsafe) return error instanceof Error ? error.message : String(error)
      throw error
    }
  },
})

function webhookBody(context: any): JsonObject {
  return objectValue(context.payload?.body) ?? objectValue(context.payload) ?? {}
}

function subscriptionNotifications(body: JsonObject): JsonObject[] {
  const value = body.value
  return Array.isArray(value) ? value.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

function notificationDedupe(notification: JsonObject): string {
  const resourceData = objectValue(notification.resourceData)
  return `graph:${notification.subscriptionId ?? 'subscription'}:${notification.changeType ?? 'change'}:${notification.resource ?? resourceData?.id ?? 'unknown'}:${resourceData?.['@odata.etag'] ?? notification.sequenceNumber ?? ''}`
}

const graphWebhookReceivedTrigger = createTrigger({
  name: 'graph_webhook_received',
  displayName: 'Graph Webhook Received',
  description: 'Receive Microsoft Graph change-notification webhook payloads.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    instructions: Property.MarkDown({
      value: `## Setup Instructions

Create a Microsoft Graph subscription with this notification URL:

\`{{webhookUrl}}\`

Microsoft Graph validates webhook endpoints with a \`validationToken\` query challenge during subscription creation. If your deployment needs automatic subscription creation, route that validation response through the public webhook endpoint before enabling subscriptions.`,
    }),
    clientState: Property.ShortText({ displayName: 'Client State', required: false }),
    changeTypes: Property.StaticMultiSelectDropdown({
      displayName: 'Change Types',
      required: false,
      options: { options: ['created', 'updated', 'deleted'].map(value => ({ label: value, value })) },
    }),
  },
  sampleData: { value: [{ changeType: 'created', resource: 'me/messages/AAMk', resourceData: { id: 'AAMk' } }] },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as { clientState?: string; changeTypes?: string[] }
    return subscriptionNotifications(webhookBody(context))
      .filter(notification => !props.clientState || notification.clientState === props.clientState)
      .filter(notification => !props.changeTypes?.length || props.changeTypes.includes(String(notification.changeType)))
      .map(notification => ({ ...notification, _dedupe_key: notificationDedupe(notification) }))
  },
})

function itemId(item: JsonObject): string {
  return String(item.id ?? item.webLink ?? JSON.stringify(item).slice(0, 120))
}

function itemMarker(item: JsonObject): string {
  return String(item.lastModifiedDateTime ?? item.receivedDateTime ?? item.createdDateTime ?? item.sentDateTime ?? item.etag ?? item['@odata.etag'] ?? JSON.stringify(item))
}

async function pollGraphItems(store: PollingStore, storeKey: string, items: JsonObject[], prefix: string): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const next: JsonObject = {}
  const changed: JsonObject[] = []
  for (const item of items) {
    const id = itemId(item)
    const marker = itemMarker(item)
    next[id] = marker
    if (previous[id] !== undefined && previous[id] !== marker) changed.push({ ...item, _dedupe_key: `${prefix}:${id}:${marker}` })
  }
  await store.put(storeKey, next)
  return changed
}

function responseItems(response: unknown): JsonObject[] {
  const value = objectValue(response)?.value
  return Array.isArray(value) ? value.filter((item): item is JsonObject => Boolean(objectValue(item))) : []
}

function pollingTrigger(name: string, displayName: string, description: string, storeKey: string, defaultPath: string, props: any = {}) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      top: Property.Number({ displayName: 'Top', required: false, defaultValue: 25 }),
      ...props,
    },
    sampleData: { id: 'item-1', lastModifiedDateTime: '2026-06-08T10:00:00Z' },
    async onEnable(context) {
      await context.store.delete(storeKey)
    },
    async onDisable(context) {
      await context.store.delete(storeKey)
    },
    async run(context) {
      const values = context.propsValue as unknown as JsonObject
      const path = typeof values.path === 'string' && values.path ? values.path : defaultPath
      const response = await graphRequest(tokenFromContext(context), path, 'GET', undefined, { $top: values.top ?? 25 })
      return pollGraphItems(context.store, storeKey, responseItems(response), `graph:${storeKey}`)
    },
  })
}

const mailMessagesChangedTrigger = pollingTrigger('mail_messages_changed', 'Mail Messages Changed', 'Poll Outlook messages after an initial baseline.', 'mailMessages', '/me/messages')
const calendarEventsChangedTrigger = pollingTrigger('calendar_events_changed', 'Calendar Events Changed', 'Poll Outlook calendar events after an initial baseline.', 'calendarEvents', '/me/events')
const driveItemsChangedTrigger = pollingTrigger('drive_items_changed', 'Drive Items Changed', 'Poll OneDrive root children after an initial baseline.', 'driveItems', '/me/drive/root/children', {
  path: Property.ShortText({ displayName: 'Graph Path', required: false }),
})
const teamChannelMessagesChangedTrigger = pollingTrigger('team_channel_messages_changed', 'Team Channel Messages Changed', 'Poll a Teams channel message collection after an initial baseline.', 'teamMessages', '', {
  path: Property.ShortText({ displayName: 'Channel Messages Graph Path', description: '/teams/{teamId}/channels/{channelId}/messages', required: true }),
})

export const microsoft365 = createPiece({
  displayName: 'Microsoft 365',
  description: 'Aggregate Microsoft Graph actions for Outlook, OneDrive, SharePoint, Teams, Planner, To Do, OneNote, Excel, and subscriptions',
  logoUrl: 'https://cdn.activepieces.com/pieces/microsoft-365.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMUNICATION],
  auth: microsoft365Auth,
  actions: [
    getMeAction,
    listUsersAction,
    getUserAction,
    listGroupsAction,
    listMessagesAction,
    getMessageAction,
    sendMailAction,
    listCalendarEventsAction,
    createCalendarEventAction,
    listContactsAction,
    getContactAction,
    createContactAction,
    listDriveItemsAction,
    getDriveItemAction,
    uploadDriveTextFileAction,
    driveDeltaAction,
    listSitesAction,
    listSiteDrivesAction,
    listTeamsAction,
    listTeamChannelsAction,
    sendChannelMessageAction,
    listChatsAction,
    sendChatMessageAction,
    listPlannerPlansAction,
    listPlannerTasksAction,
    createPlannerTaskAction,
    listTodoListsAction,
    listTodoTasksAction,
    createTodoTaskAction,
    listOneNoteNotebooksAction,
    listWorkbookWorksheetsAction,
    getWorkbookRangeAction,
    listSubscriptionsAction,
    createSubscriptionAction,
    updateSubscriptionAction,
    deleteSubscriptionAction,
    getNextPageAction,
    customApiCallAction,
  ],
  triggers: [
    graphWebhookReceivedTrigger,
    mailMessagesChangedTrigger,
    calendarEventsChangedTrigger,
    driveItemsChangedTrigger,
    teamChannelMessagesChangedTrigger,
  ],
})
