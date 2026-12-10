import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory, WebhookHandshakeStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const MONDAY_API_URL = 'https://api.monday.com/v2'
const MONDAY_FILE_API_URL = 'https://api.monday.com/v2/file'

type MondayAuthValue = string | { secret_text?: string; access_token?: string; accessToken?: string; props?: MondayAuthValue }
type MondayColumn = { id: string; title: string; type: string; settings_str?: string; description?: string }
type MondayColumnValue = Record<string, any> & { id: string; type: string; value?: string | null; text?: string | null }
type MondayStore = { put: (key: string, value: unknown) => Promise<void>; get: (key: string) => Promise<unknown> }

function getToken(auth: unknown): string {
  const value = ((auth as { props?: MondayAuthValue } | undefined)?.props ?? auth) as MondayAuthValue | undefined
  if (typeof value === 'string') return value
  const token = value?.secret_text ?? value?.access_token ?? value?.accessToken
  if (!token) throw new Error('A monday.com API token is required.')
  return token
}

async function mondayRequest(auth: unknown, query: string, variables: Record<string, unknown> = {}, apiVersion = '2023-10'): Promise<any> {
  const payload = await mondayPayloadRequest(auth, query, variables, apiVersion)
  return payload.data
}

async function mondayPayloadRequest(auth: unknown, query: string, variables: Record<string, unknown> = {}, apiVersion = '2023-10'): Promise<any> {
  const response = await fetch(MONDAY_API_URL, {
    method: 'POST',
    headers: {
      Authorization: getToken(auth),
      'API-Version': apiVersion,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  })

  const payload = await readJsonResponse(response)
  if (!response.ok) {
    throw new Error(`monday.com API error (${response.status}): ${formatMondayError(payload)}`)
  }
  if (payload?.errors?.length) {
    throw new Error(`monday.com API error: ${formatMondayError(payload)}`)
  }
  return payload
}

async function readJsonResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

function formatMondayError(payload: any): string {
  if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
    return payload.errors.map((error: any) => error?.message || JSON.stringify(error)).join('; ')
  }
  return payload?.error_message || payload?.message || payload?.raw || JSON.stringify(payload)
}

const queries = {
  listWorkspaces: `
    query listWorkspaces($limit: Int) {
      workspaces(limit: $limit) { id name }
    }`,
  listWorkspaceBoards: `
    query listWorkspaceBoards($workspaceId: ID) {
      boards(workspace_ids: [$workspaceId], order_by: created_at) { id name type }
    }`,
  listBoardGroups: `
    query listGroups($boardId: ID!) {
      boards(ids: [$boardId]) { groups { id title } }
    }`,
  listBoardColumns: `
    query listBoardColumns($boardId: ID!) {
      boards(ids: [$boardId]) { columns { id title type settings_str description } }
    }`,
  listBoardItems: `
    query listBoardItems($boardId: ID!) {
      boards(ids: [$boardId]) { items_page { items { id name } } }
    }`,
  listUsers: `
    query listUsers {
      users(newest_first: true) { id name email }
    }`,
  getItemColumnValues: `
    query getItemColumnValues($boardId: ID!, $itemId: ID!, $columnIds: [String!]) {
      boards(ids: [$boardId]) {
        items_page(query_params: {ids: [$itemId]}) {
          items {
            id
            name
            column_values(ids: $columnIds) {
              id
              type
              value
              text
              ... on ButtonValue { label }
              ... on StatusValue { label }
              ... on VoteValue { vote_count }
              ... on TagsValue { tags { name } }
              ... on BoardRelationValue { linked_item_ids }
              ... on DependencyValue { linked_item_ids }
              ... on WeekValue { start_date end_date }
            }
          }
        }
      }
    }`,
  getBoardItemValues: `
    query getBoardItemValues($boardId: ID!, $columnIds: [String!]) {
      boards(ids: [$boardId]) {
        items_page(query_params: {order_by: {column_id: "__last_updated__", direction: desc}}) {
          items {
            id
            name
            column_values(ids: $columnIds) {
              id
              type
              value
              text
              ... on ButtonValue { label }
              ... on StatusValue { label }
              ... on VoteValue { vote_count }
              ... on TagsValue { tags { name } }
              ... on BoardRelationValue { linked_item_ids }
              ... on DependencyValue { linked_item_ids }
              ... on WeekValue { start_date end_date }
            }
          }
        }
      }
    }`,
}

const mutations = {
  createItem: `
    mutation createItem($itemName: String!, $boardId: ID!, $groupId: String, $columnValues: JSON, $createLabels: Boolean) {
      create_item(item_name: $itemName, board_id: $boardId, group_id: $groupId, column_values: $columnValues, create_labels_if_missing: $createLabels) { id }
    }`,
  updateItem: `
    mutation updateItem($itemId: ID!, $boardId: ID!, $columnValues: JSON!) {
      change_multiple_column_values(item_id: $itemId, board_id: $boardId, column_values: $columnValues) { id name }
    }`,
  createWebhook: `
    mutation createWebhook($boardId: ID!, $url: String!, $event: WebhookEventType!, $config: JSON) {
      create_webhook(board_id: $boardId, url: $url, event: $event, config: $config) { id board_id }
    }`,
  deleteWebhook: `
    mutation deleteWebhook($webhookId: ID!) {
      delete_webhook(id: $webhookId) { id board_id }
    }`,
  createColumn: `
    mutation createColumn($boardId: ID!, $columnTitle: String!, $columnType: ColumnType!) {
      create_column(board_id: $boardId, title: $columnTitle, column_type: $columnType) { id }
    }`,
  createGroup: `
    mutation createGroup($boardId: ID!, $groupName: String!) {
      create_group(board_id: $boardId, group_name: $groupName) { id }
    }`,
  createUpdate: `
    mutation createUpdate($itemId: ID!, $body: String!) {
      create_update(item_id: $itemId, body: $body) { id }
    }`,
}

const mondayAuth = PieceAuth.SecretText({
  displayName: 'API v2 Token',
  description: 'Log into monday.com, open Administration > API, then copy your personal API token.',
  required: true,
})

const notWritableColumnTypes = new Set([
  'unsupported', 'auto_number', 'name', 'color_picker', 'button', 'mirror', 'subtasks', 'item_id',
  'creation_log', 'file', 'formula', 'doc', 'last_updated', 'progress', 'tags', 'time_tracking', 'vote',
])

const columnTypeOptions = [
  { label: 'Auto Number', value: 'auto_number' },
  { label: 'Color Picker', value: 'color_picker' },
  { label: 'Checkbox', value: 'checkbox' },
  { label: 'Country', value: 'country' },
  { label: 'Creation Log', value: 'creation_log' },
  { label: 'Date', value: 'date' },
  { label: 'Dropdown', value: 'dropdown' },
  { label: 'Email', value: 'email' },
  { label: 'Hour', value: 'hour' },
  { label: 'Item ID', value: 'item_id' },
  { label: 'Last Updated', value: 'last_updated' },
  { label: 'Link', value: 'link' },
  { label: 'Location', value: 'location' },
  { label: 'Long Text', value: 'long_text' },
  { label: 'Numbers', value: 'numbers' },
  { label: 'People', value: 'people' },
  { label: 'Phone', value: 'phone' },
  { label: 'Progress Tracking', value: 'progress' },
  { label: 'Rating', value: 'rating' },
  { label: 'Status', value: 'status' },
  { label: 'Tags', value: 'tags' },
  { label: 'Text', value: 'text' },
  { label: 'Timeline', value: 'timeline' },
  { label: 'Time Tracking', value: 'time_tracking' },
  { label: 'Vote', value: 'vote' },
  { label: 'Week', value: 'week' },
  { label: 'World Clock', value: 'world_clock' },
]

async function listWorkspaces(auth: unknown) {
  const data = await mondayRequest(auth, queries.listWorkspaces, { limit: 100 })
  return data.workspaces ?? []
}

async function listWorkspaceBoards(auth: unknown, workspaceId: string) {
  const data = await mondayRequest(auth, queries.listWorkspaceBoards, { workspaceId })
  return data.boards ?? []
}

async function listBoardGroups(auth: unknown, boardId: string) {
  const data = await mondayRequest(auth, queries.listBoardGroups, { boardId })
  return data.boards?.[0]?.groups ?? []
}

async function listBoardColumns(auth: unknown, boardId: string): Promise<MondayColumn[]> {
  const data = await mondayRequest(auth, queries.listBoardColumns, { boardId })
  return data.boards?.[0]?.columns ?? []
}

async function listBoardItems(auth: unknown, boardId: string) {
  const data = await mondayRequest(auth, queries.listBoardItems, { boardId })
  return data.boards?.[0]?.items_page?.items ?? []
}

async function listUsers(auth: unknown) {
  const data = await mondayRequest(auth, queries.listUsers)
  return data.users ?? []
}

const mondayCommon = {
  workspace_id: (required = true) => Property.Dropdown({
    auth: mondayAuth,
    displayName: 'Workspace ID',
    required,
    refreshers: [],
    options: async ({ auth }) => {
      if (!auth) return { disabled: true, placeholder: 'connect your account first', options: [] }
      const workspaces = await listWorkspaces(auth)
      return { disabled: false, options: workspaces.map((workspace: any) => ({ label: workspace.name, value: workspace.id })) }
    },
  }),
  board_id: (required = true) => Property.Dropdown({
    auth: mondayAuth,
    displayName: 'Board ID',
    required,
    refreshers: ['workspace_id'],
    options: async ({ auth, workspace_id }) => {
      if (!auth || !workspace_id) {
        return { disabled: true, placeholder: 'connect your account first and select your workspace.', options: [] }
      }
      const boards = await listWorkspaceBoards(auth, String(workspace_id))
      return {
        disabled: false,
        options: boards.filter((board: any) => board.type === 'board').map((board: any) => ({ label: board.name, value: board.id })),
      }
    },
  }),
  group_id: (required = false) => Property.Dropdown({
    auth: mondayAuth,
    displayName: 'Board Group ID',
    required,
    refreshers: ['board_id'],
    options: async ({ auth, board_id }) => {
      if (!auth || !board_id) {
        return { disabled: true, placeholder: 'connect your account first and select workspace board.', options: [] }
      }
      const groups = await listBoardGroups(auth, String(board_id))
      return { disabled: false, options: groups.map((group: any) => ({ label: group.title, value: group.id })) }
    },
  }),
  item_id: (required = true) => Property.Dropdown({
    auth: mondayAuth,
    displayName: 'Item ID',
    required,
    refreshers: ['board_id'],
    options: async ({ auth, board_id }) => {
      if (!auth || !board_id) {
        return { disabled: true, placeholder: 'connect your account first and select workspace board.', options: [] }
      }
      const items = await listBoardItems(auth, String(board_id))
      return { disabled: false, options: items.map((item: any) => ({ label: item.name, value: item.id })) }
    },
  }),
  columnIds: (required = true) => Property.MultiSelectDropdown({
    auth: mondayAuth,
    displayName: 'Column IDs',
    description: 'Limit data output by specifying column IDs; leave empty to display all columns.',
    required,
    refreshers: ['board_id'],
    options: async ({ auth, board_id }) => {
      if (!auth || !board_id) {
        return { disabled: true, placeholder: 'connect your account first and select workspace board.', options: [] }
      }
      const columns = await listBoardColumns(auth, String(board_id))
      return { disabled: false, options: columns.map(column => ({ label: column.title, value: column.id })) }
    },
  }),
  columnValues: Property.DynamicProperties({
    auth: mondayAuth,
    displayName: 'Columns',
    required: true,
    refreshers: ['board_id'],
    props: async ({ auth, board_id }) => {
      const fields: Record<string, any> = {}
      if (!auth || !board_id) return fields
      const columns = await listBoardColumns(auth, String(board_id))
      const usersByColumn = columns.some(column => column.type === 'people') ? await listUsers(auth) : []
      for (const column of columns) {
        if (notWritableColumnTypes.has(column.type)) continue
        if (column.type === 'people') {
          fields[column.id] = Property.StaticMultiSelectDropdown({
            displayName: column.title,
            required: false,
            options: {
              disabled: false,
              options: usersByColumn.map((user: any) => ({ label: `${user.name} (${user.email})`, value: user.id })),
            },
          })
          continue
        }
        const prop = convertMondayColumnToProperty(column)
        if (prop) fields[column.id] = prop
      }
      return fields
    },
  }),
}

function convertMondayColumnToProperty(column: MondayColumn) {
  switch (column.type) {
    case 'checkbox':
      return Property.Checkbox({ displayName: column.title, required: false })
    case 'board_relation':
      return Property.ShortText({
        displayName: column.title,
        description: 'A list of item IDs to connect with. Example: [125345, 5846475]',
        required: false,
      })
    case 'country':
      return Property.ShortText({
        displayName: column.title,
        description: "The ISO 2-letter code and country name separated by a dash. Example: US-United States",
        required: false,
      })
    case 'date':
      return Property.DateTime({ displayName: column.title, description: 'Use YYYY-MM-DD HH:mm:ss format.', required: false })
    case 'dependency':
      return Property.ShortText({
        displayName: column.title,
        description: 'A list of item IDs from the same board. Example: [188392, 20339]',
        required: false,
      })
    case 'dropdown':
      return Property.StaticMultiSelectDropdown({
        displayName: column.title,
        required: false,
        options: { disabled: false, options: getDropdownLabels(column).map(label => ({ label, value: label })) },
      })
    case 'email':
    case 'link':
    case 'text':
      return Property.ShortText({ displayName: column.title, required: false })
    case 'hour':
      return Property.ShortText({
        displayName: column.title,
        description: "Represent time in 24-hour format, like '16:30' or '2:00'.",
        required: false,
      })
    case 'location':
      return Property.ShortText({
        displayName: column.title,
        description: 'Use latitude|longitude|address(optional). Example: 37.7749|-122.4194|San Francisco, CA, USA.',
        required: false,
      })
    case 'long_text':
      return Property.LongText({ displayName: column.title, required: false })
    case 'numbers':
    case 'rating':
      return Property.Number({ displayName: column.title, required: false })
    case 'phone':
      return Property.ShortText({
        displayName: column.title,
        description: 'Enter phone-country, for example 1234567890-US.',
        required: false,
      })
    case 'status':
      return Property.StaticDropdown({
        displayName: column.title,
        required: false,
        options: { disabled: false, options: getStatusLabels(column).map(label => ({ label, value: label })) },
      })
    case 'timeline':
    case 'week':
      return Property.ShortText({
        displayName: column.title,
        description: "Enter start and end dates as YYYY-MM-DD;YYYY-MM-DD.",
        required: false,
      })
    case 'world_clock':
      return Property.ShortText({
        displayName: column.title,
        description: 'Enter timezone in Continent/City format, for example Europe/London.',
        required: false,
      })
    default:
      return null
  }
}

function getDropdownLabels(column: MondayColumn): string[] {
  const labels = safeJson(column.settings_str)?.labels
  if (!Array.isArray(labels)) return []
  return labels.map((label: any) => label?.name).filter(Boolean)
}

function getStatusLabels(column: MondayColumn): string[] {
  const labels = safeJson(column.settings_str)?.labels
  if (!labels || typeof labels !== 'object') return []
  return Object.values(labels).filter((label): label is string => typeof label === 'string' && label.length > 0)
}

function generateColumnTypeMap(columns: MondayColumn[]): Record<string, string> {
  const result: Record<string, string> = {}
  for (const column of columns) result[column.id] = column.type
  return result
}

function convertColumnValues(columns: MondayColumn[], input: Record<string, any> = {}): Record<string, unknown> {
  const typeMap = generateColumnTypeMap(columns)
  const result: Record<string, unknown> = {}
  for (const [columnId, value] of Object.entries(input)) {
    if (value === '' || value === undefined || value === null) continue
    result[columnId] = convertPropValueToMondayColumnValue(typeMap[columnId], value)
  }
  return result
}

function convertPropValueToMondayColumnValue(columnType: string | undefined, propValue: any): unknown {
  switch (columnType) {
    case 'checkbox':
      return { checked: propValue ? 'true' : 'false' }
    case 'board_relation':
    case 'dependency':
      return { item_ids: parseArrayValue(propValue) }
    case 'country': {
      const [countryCode, countryName] = String(propValue).split('-')
      return { countryCode, countryName }
    }
    case 'date': {
      const { date, time } = dateParts(propValue)
      return { date, time }
    }
    case 'dropdown':
      return { labels: Array.isArray(propValue) ? propValue : [propValue] }
    case 'email':
      return { email: propValue, text: propValue }
    case 'hour': {
      const [hour, minute] = String(propValue).split(':')
      return { hour: Number(hour) || 0, minute: Number(minute) || 0 }
    }
    case 'link':
      return { url: propValue, text: propValue }
    case 'location': {
      const [lat, lng, address] = String(propValue).split('|')
      return { lat: lat || '', lng: lng || '', address: address || '' }
    }
    case 'long_text':
      return { text: propValue }
    case 'numbers':
      return String(propValue)
    case 'people':
      return { personsAndTeams: (Array.isArray(propValue) ? propValue : [propValue]).filter(Boolean).map(id => ({ id, kind: 'person' })) }
    case 'phone': {
      const [phone, countryShortName] = String(propValue).split('-')
      return { phone: `+${phone}`, countryShortName }
    }
    case 'rating':
      return { rating: Number(propValue) }
    case 'status':
      return { label: propValue }
    case 'timeline': {
      const [from, to] = String(propValue).split(';')
      return { from, to }
    }
    case 'week': {
      const [startDate, endDate] = String(propValue).split(';')
      return { startDate, endDate }
    }
    case 'world_clock':
      return { timezone: propValue }
    case 'text':
    default:
      return propValue
  }
}

function dateParts(value: unknown): { date: string; time: string } {
  const date = new Date(String(value))
  const valid = Number.isNaN(date.getTime()) ? new Date() : date
  const iso = valid.toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) }
}

function parseArrayValue(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return []
  const parsed = safeJson(value)
  return Array.isArray(parsed) ? parsed : []
}

function parseColumnValue(columnValue: MondayColumnValue): unknown {
  switch (columnValue.type) {
    case 'button':
      return columnValue.label
    case 'checkbox':
      return safeJson(columnValue.value)?.checked ?? false
    case 'board_relation':
      return columnValue.linked_item_ids ?? []
    case 'dependency': {
      const linked = columnValue.linked_item_ids
      return typeof linked === 'string' ? safeJson(linked) ?? [] : linked ?? []
    }
    case 'subtasks': {
      const linkedPulseIds = safeJson(columnValue.value)?.linkedPulseIds
      return Array.isArray(linkedPulseIds) ? linkedPulseIds.map((item: any) => item.linkedPulseId) : []
    }
    case 'color_picker':
      return safeJson(columnValue.value)?.color?.hex ?? null
    case 'country':
      return safeJson(columnValue.value)?.countryName ?? null
    case 'creation_log':
      return safeJson(columnValue.value)?.created_at ?? null
    case 'date': {
      const parsed = safeJson(columnValue.value)
      return parsed ? `${parsed.date} ${parsed.time}` : null
    }
    case 'doc':
      return safeJson(columnValue.value)?.files?.[0]?.linkToFile ?? null
    case 'dropdown':
      return safeJson(columnValue.value)?.ids ?? []
    case 'email':
      return safeJson(columnValue.value)?.email ?? null
    case 'file':
      return columnValue.text
    case 'hour': {
      const parsed = safeJson(columnValue.value)
      return parsed ? `${parsed.hour}:${parsed.minute}` : null
    }
    case 'item_id':
      return safeJson(columnValue.value)?.item_id ?? null
    case 'last_updated':
      return safeJson(columnValue.value)?.updated_at ?? null
    case 'link':
      return safeJson(columnValue.value)?.url ?? null
    case 'location':
      return safeJson(columnValue.value)?.address ?? null
    case 'long_text':
      return safeJson(columnValue.value)?.text ?? null
    case 'mirror':
      return null
    case 'numbers': {
      const parsed = safeJson(columnValue.value)
      return parsed === undefined || parsed === null ? null : Number(parsed)
    }
    case 'people': {
      const people = safeJson(columnValue.value)?.personsAndTeams
      return Array.isArray(people) ? people.map((item: any) => item.id) : []
    }
    case 'phone':
      return safeJson(columnValue.value)?.phone ?? null
    case 'rating':
      return safeJson(columnValue.value)?.rating ?? null
    case 'status':
      return columnValue.label
    case 'tags':
      return Array.isArray(columnValue.tags) ? columnValue.tags.map((item: any) => item.name) : []
    case 'text':
      return safeJson(columnValue.value) ?? columnValue.text ?? null
    case 'timeline': {
      const parsed = safeJson(columnValue.value)
      return parsed ? { from: parsed.from, to: parsed.to } : null
    }
    case 'time_tracking':
      return safeJson(columnValue.value)?.duration ?? null
    case 'vote':
      return columnValue.vote_count ?? 0
    case 'week':
      return { startDate: columnValue.start_date, endDate: columnValue.end_date }
    case 'world_clock':
      return safeJson(columnValue.value)?.timezone ?? null
    default:
      return columnValue.text ?? columnValue.value ?? null
  }
}

function safeJson(value: unknown): any {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

function transformItem(item: any): Record<string, unknown> {
  const transformed: Record<string, unknown> = { id: item.id, name: item.name }
  for (const column of item.column_values ?? []) {
    transformed[column.id] = parseColumnValue(column)
  }
  return transformed
}

async function normalizeFile(file: unknown, explicitName?: string): Promise<{ blob: Blob; filename: string }> {
  const resolved = await resolveFileInput(file, { defaultFilename: explicitName || 'upload' })
  return {
    blob: new Blob([resolved.bytes], { type: resolved.mimeType }),
    filename: explicitName || resolved.filename || 'upload',
  }
}

const createColumnAction = createAction({
  auth: mondayAuth,
  name: 'monday_create_column',
  displayName: 'Create Column',
  description: 'Creates a new column in board.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    column_title: Property.ShortText({ displayName: 'Column Title', required: true }),
    column_type: Property.StaticDropdown({ displayName: 'Column Type', required: true, options: { disabled: false, options: columnTypeOptions } }),
  },
  async run(context) {
    const { board_id, column_title, column_type } = context.propsValue as Record<string, string>
    return mondayPayloadRequest(context.auth, mutations.createColumn, { boardId: board_id, columnTitle: column_title, columnType: column_type })
  },
})

const createGroupAction = createAction({
  auth: mondayAuth,
  name: 'monday_create_group',
  displayName: 'Create Group',
  description: 'Creates a new group in board.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    group_name: Property.ShortText({ displayName: 'Group Name', required: true }),
  },
  async run(context) {
    const { board_id, group_name } = context.propsValue as Record<string, string>
    return mondayPayloadRequest(context.auth, mutations.createGroup, { boardId: board_id, groupName: group_name })
  },
})

const createItemAction = createAction({
  auth: mondayAuth,
  name: 'monday_create_item',
  displayName: 'Create Item',
  description: 'Creates a new item inside a board.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    group_id: mondayCommon.group_id(false),
    item_name: Property.ShortText({ displayName: 'Item Name', description: 'Item Name', required: true }),
    column_values: mondayCommon.columnValues,
    create_labels_if_missing: Property.Checkbox({
      displayName: 'Create Labels if Missing',
      description: 'Creates status/dropdown labels if they are missing. This requires permission to change the board structure.',
      defaultValue: false,
      required: false,
    }),
  },
  async run(context) {
    const { board_id, group_id, item_name, column_values, create_labels_if_missing } = context.propsValue as Record<string, any>
    const columns = await listBoardColumns(context.auth, board_id)
    const mondayColumnValues = convertColumnValues(columns, column_values)
    return mondayPayloadRequest(context.auth, mutations.createItem, {
      itemName: item_name,
      boardId: board_id,
      groupId: group_id,
      columnValues: JSON.stringify(mondayColumnValues),
      createLabels: create_labels_if_missing ?? false,
    })
  },
})

const createUpdateAction = createAction({
  auth: mondayAuth,
  name: 'monday_create_update',
  displayName: 'Create Update',
  description: 'Creates a new update.',
  props: {
    item_id: Property.ShortText({ displayName: 'Item ID', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const { item_id, body } = context.propsValue as Record<string, string>
    return mondayPayloadRequest(context.auth, mutations.createUpdate, { itemId: item_id, body })
  },
})

const getBoardItemValuesAction = createAction({
  auth: mondayAuth,
  name: 'monday_get_board_values',
  displayName: 'Get Board Values',
  description: "Gets a list of board's items.",
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    column_ids: mondayCommon.columnIds(false),
  },
  async run(context) {
    const { board_id, column_ids } = context.propsValue as Record<string, any>
    const data = await mondayRequest(context.auth, queries.getBoardItemValues, { boardId: board_id, columnIds: column_ids })
    return (data.boards?.[0]?.items_page?.items ?? []).map(transformItem)
  },
})

const getItemsColumnValuesAction = createAction({
  auth: mondayAuth,
  name: 'monday_get_item_column_values',
  displayName: "Get an Item's Column Values",
  description: 'Gets column values of an item.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    item_id: mondayCommon.item_id(true),
    column_ids: mondayCommon.columnIds(false),
  },
  async run(context) {
    const { board_id, item_id, column_ids } = context.propsValue as Record<string, any>
    const data = await mondayRequest(context.auth, queries.getItemColumnValues, { boardId: board_id, itemId: item_id, columnIds: column_ids })
    const item = data.boards?.[0]?.items_page?.items?.[0]
    return item ? transformItem(item) : null
  },
})

const updateColumnValuesOfItemAction = createAction({
  auth: mondayAuth,
  name: 'monday_update_column_values_of_item',
  displayName: 'Update Column Values of Specific Item',
  description: 'Updates multiple columns values of specific item.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    item_id: mondayCommon.item_id(true),
    column_values: mondayCommon.columnValues,
  },
  async run(context) {
    const { board_id, item_id, column_values } = context.propsValue as Record<string, any>
    const columns = await listBoardColumns(context.auth, board_id)
    const mondayColumnValues = convertColumnValues(columns, column_values)
    return mondayPayloadRequest(context.auth, mutations.updateItem, {
      boardId: board_id,
      itemId: item_id,
      columnValues: JSON.stringify(mondayColumnValues),
    })
  },
})

const updateItemNameAction = createAction({
  auth: mondayAuth,
  name: 'monday_update_item_name',
  displayName: 'Update Item Name',
  description: 'Updates an item name.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    item_id: mondayCommon.item_id(true),
    name: Property.ShortText({ displayName: 'New Item name', required: true }),
  },
  async run(context) {
    const { board_id, item_id, name } = context.propsValue as Record<string, string>
    return mondayPayloadRequest(context.auth, mutations.updateItem, {
      boardId: board_id,
      itemId: item_id,
      columnValues: JSON.stringify({ name }),
    })
  },
})

const uploadFileToColumnAction = createAction({
  auth: mondayAuth,
  name: 'monday_upload_file_to_column',
  displayName: 'Upload File to Column',
  description: 'Upload a file to a column in Monday.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    item_id: mondayCommon.item_id(true),
    file_column_id: Property.Dropdown({
      auth: mondayAuth,
      displayName: 'File Column ID',
      required: true,
      refreshers: ['board_id'],
      options: async ({ auth, board_id }) => {
        if (!auth || !board_id) {
          return { disabled: true, placeholder: 'connect your account first and select workspace board.', options: [] }
        }
        const columns = await listBoardColumns(auth, String(board_id))
        return {
          disabled: false,
          options: columns.filter(column => column.type === 'file').map(column => ({ label: column.title, value: column.id })),
        }
      },
    }),
    file: Property.File({ displayName: 'File', description: 'The file URL or base64 to upload.', required: true }),
    file_name: Property.ShortText({ displayName: 'File Name', required: true }),
  },
  async run(context) {
    const { item_id, file_column_id, file_name, file } = context.propsValue as Record<string, any>
    const normalized = await normalizeFile(file, file_name)
    const formData = new FormData()
    formData.append('query', `mutation($item_id: ID!, $column_id: String!, $file: File!) {
      add_file_to_column(item_id: $item_id, column_id: $column_id, file: $file) {
        id
        url
        name
        file_size
        file_extension
        created_at
      }
    }`)
    formData.append('variables', JSON.stringify({ item_id, column_id: file_column_id }))
    formData.append('map', JSON.stringify({ file: 'variables.file' }))
    formData.append('file', normalized.blob, normalized.filename)

    const response = await fetch(MONDAY_FILE_API_URL, {
      method: 'POST',
      headers: {
        Authorization: getToken(context.auth),
        'API-Version': '2024-01',
      },
      body: formData,
    })
    const payload = await readJsonResponse(response)
    if (!response.ok || payload?.errors?.length) {
      throw new Error(`monday.com file upload error (${response.status}): ${formatMondayError(payload)}`)
    }
    return payload
  },
})

async function createMondayWebhook(auth: unknown, boardId: string, webhookUrl: string, event: string, config?: string) {
  const data = await mondayRequest(auth, mutations.createWebhook, { boardId, url: webhookUrl, event, config })
  return data.create_webhook
}

async function deleteMondayWebhook(auth: unknown, webhookId: string) {
  return mondayRequest(auth, mutations.deleteWebhook, { webhookId })
}

const newItemInBoardTrigger = createTrigger({
  auth: mondayAuth,
  name: 'monday_new_item_in_board',
  displayName: 'New Item in Board',
  description: 'Triggers when a new item is created in board.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
  },
  type: TriggerStrategy.WEBHOOK,
  sampleData: {
    event: {
      userId: 9603417,
      originalTriggerUuid: null,
      boardId: 1771812698,
      pulseId: 1772099344,
      pulseName: 'Create_item webhook',
      groupId: 'topics',
      groupName: 'Group Title',
      groupColor: '#579bfc',
      isTopGroup: true,
      columnValues: {},
      app: 'monday',
      type: 'create_pulse',
      triggerTime: '2021-10-11T09:07:28.210Z',
      subscriptionId: 73759690,
      triggerUuid: 'b5ed2e17c530f43668de130142445cba',
    },
  },
  async onEnable(context) {
    const { board_id } = context.propsValue as { board_id: string }
    const webhook = await createMondayWebhook(context.auth, board_id, context.webhookUrl, 'create_item')
    await (context.store as MondayStore).put('monday_new_item_trigger', webhook)
  },
  async onDisable(context) {
    const webhook = await (context.store as MondayStore).get('monday_new_item_trigger') as { id?: string } | undefined
    if (webhook?.id) await deleteMondayWebhook(context.auth, webhook.id)
  },
  async run(context) {
    const payload = context.payload.body as any
    const transformedValues: Record<string, unknown> = {}
    try {
      const data = await mondayRequest(context.auth, queries.getItemColumnValues, {
        boardId: payload.event.boardId,
        itemId: payload.event.pulseId,
      })
      const item = data.boards?.[0]?.items_page?.items?.[0]
      for (const column of item?.column_values ?? []) {
        transformedValues[column.id] = parseColumnValue(column)
      }
    } catch (error) {
      console.error(error)
    }
    return [{ ...payload, columnValues: transformedValues }]
  },
  handshakeConfiguration: {
    strategy: WebhookHandshakeStrategy.BODY_PARAM_PRESENT,
    paramName: 'challenge',
  },
  async onHandshake(context) {
    return { status: 200, body: { challenge: (context.payload.body as Record<string, unknown>).challenge } }
  },
})

const specificColumnValueUpdatedTrigger = createTrigger({
  auth: mondayAuth,
  name: 'monday_specific_column_updated',
  displayName: 'Specific Column Value Updated in Board',
  description: 'Triggers when a specific column value is updated in board.',
  props: {
    workspace_id: mondayCommon.workspace_id(true),
    board_id: mondayCommon.board_id(true),
    column_id: Property.Dropdown({
      auth: mondayAuth,
      displayName: 'Column ID',
      required: true,
      refreshers: ['board_id'],
      options: async ({ auth, board_id }) => {
        if (!auth || !board_id) {
          return { disabled: true, placeholder: 'connect your account first and select workspace board.', options: [] }
        }
        const columns = await listBoardColumns(auth, String(board_id))
        return {
          disabled: false,
          options: columns.filter(column => !notWritableColumnTypes.has(column.type)).map(column => ({ label: column.title, value: column.id })),
        }
      },
    }),
  },
  type: TriggerStrategy.WEBHOOK,
  sampleData: {
    event: {
      app: 'monday',
      type: 'update_column_value',
      triggerTime: '2024-01-08T04:41:55.245Z',
      subscriptionId: 3209024,
      userId: 53812737,
      originalTriggerUuid: null,
      boardId: 1835745535,
      groupId: 'topics',
      pulseId: 1835700420,
      pulseName: 'Sample Item',
      columnId: 'country',
      columnType: 'country',
      columnTitle: 'Country',
      value: { countryCode: 'AW', countryName: 'Aruba', changed_at: '2024-01-08T04:42:00.109Z' },
      previousValue: { changed_at: '2024-01-08T04:41:39.461Z', countryCode: 'IO', countryName: 'British Indian Ocean Territory' },
      changedAt: 1704688953.239433,
      isTopGroup: true,
      triggerUuid: '72a1ec82ea678e03b55b050711b71e9d',
    },
  },
  async onEnable(context) {
    const { board_id, column_id } = context.propsValue as { board_id: string; column_id: string }
    const webhook = await createMondayWebhook(
      context.auth,
      board_id,
      context.webhookUrl,
      'change_specific_column_value',
      JSON.stringify({ columnId: column_id }),
    )
    await (context.store as MondayStore).put('monday_specific_column_updated', webhook)
  },
  async onDisable(context) {
    const webhook = await (context.store as MondayStore).get('monday_specific_column_updated') as { id?: string } | undefined
    if (webhook?.id) await deleteMondayWebhook(context.auth, webhook.id)
  },
  async run(context) {
    return [context.payload.body]
  },
  handshakeConfiguration: {
    strategy: WebhookHandshakeStrategy.BODY_PARAM_PRESENT,
    paramName: 'challenge',
  },
  async onHandshake(context) {
    return { status: 200, body: { challenge: (context.payload.body as Record<string, unknown>).challenge } }
  },
})

export const monday = createPiece({
  displayName: 'monday.com',
  description: 'Work operating system for businesses',
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/monday.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['kanarelo', 'haseebrehmanpc', 'kishanprmr', 'MoShizzle', 'AbdulTheActivePiecer', 'khaledmashaly', 'abuaboud'],
  auth: mondayAuth,
  actions: [
    createColumnAction,
    createGroupAction,
    createItemAction,
    createUpdateAction,
    getBoardItemValuesAction,
    getItemsColumnValuesAction,
    updateColumnValuesOfItemAction,
    updateItemNameAction,
    uploadFileToColumnAction,
  ],
  triggers: [newItemInBoardTrigger, specificColumnValueUpdatedTrigger],
})
