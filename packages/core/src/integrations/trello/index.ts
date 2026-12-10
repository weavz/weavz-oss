import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type TrelloAuth = { apiKey: string; token: string }
type Store = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }

const BASE_URL = 'https://api.trello.com/1'

const trelloAuth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Trello API key and user token from https://trello.com/app-key. Trello REST authorization is token-based/OAuth 1.0, so this integration uses the official API key + token path.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    token: PieceAuth.SecretText({ displayName: 'User Token', required: true }),
  },
  validate: async ({ auth }) => {
    try {
      await trelloRequest(readAuth(auth), '/members/me')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Invalid Trello credentials.' }
    }
  },
})

function readAuth(auth: unknown): TrelloAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth ? (auth as { props?: TrelloAuth }).props : auth as TrelloAuth | undefined
  if (!value?.apiKey || !value?.token) throw new Error('Trello API key and user token are required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function appendQuery(path: string, auth: TrelloAuth, query?: JsonObject): string {
  const params = new URLSearchParams({ key: auth.apiKey, token: auth.token })
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  return `${path}${path.includes('?') ? '&' : '?'}${params.toString()}`
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function trelloRequest(auth: TrelloAuth, path: string, method = 'GET', query?: JsonObject, body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Trello API path must start with /.')
  const response = await fetch(`${BASE_URL}${appendQuery(path, auth, query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Trello API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function requireConfirm(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function recordsFrom(data: unknown): JsonObject[] {
  if (Array.isArray(data)) return data.filter((item): item is JsonObject => Boolean(objectValue(item)))
  const object = objectValue(data)
  for (const key of ['cards', 'actions', 'boards', 'data']) {
    const value = object?.[key]
    if (Array.isArray(value)) return value.filter((item): item is JsonObject => Boolean(objectValue(item)))
  }
  return []
}

function recordVersion(record: JsonObject): string {
  return String(record.dateLastActivity ?? record.date ?? record.closed ?? record.name ?? record.desc ?? JSON.stringify(record))
}

async function emitChanges(store: Store, key: string, records: JsonObject[], prefix: string): Promise<JsonObject[]> {
  const previous = objectValue(await store.get(key)) ?? {}
  const next: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: JsonObject[] = []
  records.forEach((record, index) => {
    const id = String(record.id ?? record.idMemberCreator ?? record.idCard ?? index)
    const version = recordVersion(record)
    const prior = previous[id]
    next[id] = version
    if (!hasValue(prior) || prior !== version) changed.push({ ...record, _change_type: hasValue(prior) ? 'updated' : 'created', _dedupe_key: `${prefix}:${id}:${version}` })
  })
  await store.put(key, next)
  return Object.keys(previous).length ? changed : []
}

const listBoardsAction = createAction({
  name: 'list_boards',
  displayName: 'List Boards',
  description: 'List Trello boards visible to the connected member.',
  requireAuth: true,
  props: {
    filter: Property.ShortText({ displayName: 'Filter', description: 'Examples: open, closed, all, organization.', required: false, defaultValue: 'open' }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'name,url,closed,dateLastActivity' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), '/members/me/boards', 'GET', compact({ filter: props.filter ?? 'open', fields: props.fields }))
  },
})

const getBoardAction = createAction({
  name: 'get_board',
  displayName: 'Get Board',
  description: 'Get a Trello board by ID.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { boardId: string; fields?: string }
    return trelloRequest(readAuth(context.auth), `/boards/${encodeSegment(props.boardId)}`, 'GET', compact({ fields: props.fields }))
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search Trello boards, cards, members, and organizations accessible to the token.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    modelTypes: Property.ShortText({ displayName: 'Model Types', description: 'Comma-separated list such as cards,boards,members.', required: false }),
    boardIds: Property.ShortText({ displayName: 'Board IDs', description: 'Comma-separated board IDs to limit card search.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), '/search', 'GET', compact({ query: props.query, modelTypes: props.modelTypes, idBoards: props.boardIds, cards_limit: props.limit }))
  },
})

const listListsAction = createAction({
  name: 'list_lists',
  displayName: 'List Lists',
  description: 'List lists on a Trello board.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    filter: Property.ShortText({ displayName: 'Filter', required: false, defaultValue: 'open' }),
  },
  async run(context) {
    const props = context.propsValue as { boardId: string; filter?: string }
    return trelloRequest(readAuth(context.auth), `/boards/${encodeSegment(props.boardId)}/lists`, 'GET', compact({ filter: props.filter ?? 'open' }))
  },
})

const createListAction = createAction({
  name: 'create_list',
  displayName: 'Create List',
  description: 'Create a list on a Trello board.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    position: Property.ShortText({ displayName: 'Position', description: 'top, bottom, or a positive number.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), '/lists', 'POST', compact({ idBoard: props.boardId, name: props.name, pos: props.position }))
  },
})

const updateListAction = createAction({
  name: 'update_list',
  displayName: 'Update List',
  description: 'Update a Trello list name, position, board, or archived state.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    closed: Property.Checkbox({ displayName: 'Archived', required: false }),
    position: Property.ShortText({ displayName: 'Position', required: false }),
    boardId: Property.ShortText({ displayName: 'Move to Board ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/lists/${encodeSegment(String(props.listId))}`, 'PUT', compact({ name: props.name, closed: props.closed, pos: props.position, idBoard: props.boardId }))
  },
})

const listCardsAction = createAction({
  name: 'list_cards',
  displayName: 'List Cards',
  description: 'List cards on a board or list.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    listId: Property.ShortText({ displayName: 'List ID', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', required: false, defaultValue: 'open' }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'name,desc,url,idList,closed,dateLastActivity,due' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.listId) return trelloRequest(readAuth(context.auth), `/lists/${encodeSegment(String(props.listId))}/cards`, 'GET', compact({ filter: props.filter, fields: props.fields }))
    if (props.boardId) return trelloRequest(readAuth(context.auth), `/boards/${encodeSegment(String(props.boardId))}/cards`, 'GET', compact({ filter: props.filter, fields: props.fields }))
    throw new Error('Provide either Board ID or List ID.')
  },
})

const getCardAction = createAction({
  name: 'get_card',
  displayName: 'Get Card',
  description: 'Get a Trello card by ID.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', required: false }),
    includeMembers: Property.Checkbox({ displayName: 'Include Members', required: false }),
    includeChecklists: Property.Checkbox({ displayName: 'Include Checklists', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}`, 'GET', compact({ fields: props.fields, members: props.includeMembers, checklists: props.includeChecklists }))
  },
})

const createCardAction = createAction({
  name: 'create_card',
  displayName: 'Create Card',
  description: 'Create a Trello card in a list.',
  requireAuth: true,
  props: {
    listId: Property.ShortText({ displayName: 'List ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    due: Property.ShortText({ displayName: 'Due Date', description: 'ISO date/time or Trello-supported due string.', required: false }),
    memberIds: Property.ShortText({ displayName: 'Member IDs', description: 'Comma-separated member IDs.', required: false }),
    labelIds: Property.ShortText({ displayName: 'Label IDs', description: 'Comma-separated label IDs.', required: false }),
    position: Property.ShortText({ displayName: 'Position', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), '/cards', 'POST', compact({ idList: props.listId, name: props.name, desc: props.description, due: props.due, idMembers: props.memberIds, idLabels: props.labelIds, pos: props.position }))
  },
})

const updateCardAction = createAction({
  name: 'update_card',
  displayName: 'Update Card',
  description: 'Update Trello card fields, including name, description, due date, list, labels, members, and archived state.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    listId: Property.ShortText({ displayName: 'List ID', required: false }),
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    due: Property.ShortText({ displayName: 'Due Date', required: false }),
    closed: Property.Checkbox({ displayName: 'Archived', required: false }),
    memberIds: Property.ShortText({ displayName: 'Member IDs', required: false }),
    labelIds: Property.ShortText({ displayName: 'Label IDs', required: false }),
    position: Property.ShortText({ displayName: 'Position', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}`, 'PUT', compact({ name: props.name, desc: props.description, idList: props.listId, idBoard: props.boardId, due: props.due, closed: props.closed, idMembers: props.memberIds, idLabels: props.labelIds, pos: props.position }))
  },
})

const moveCardAction = createAction({
  name: 'move_card',
  displayName: 'Move Card',
  description: 'Move a Trello card to another list, and optionally another board.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    listId: Property.ShortText({ displayName: 'Destination List ID', required: true }),
    boardId: Property.ShortText({ displayName: 'Destination Board ID', required: false }),
    position: Property.ShortText({ displayName: 'Position', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}`, 'PUT', compact({ idList: props.listId, idBoard: props.boardId, pos: props.position }))
  },
})

const archiveCardAction = createAction({
  name: 'archive_card',
  displayName: 'Archive Card',
  description: 'Archive one exact Trello card. Requires confirmation.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    confirmArchive: Property.Checkbox({ displayName: 'Confirm Archive', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmArchive, 'Enable Confirm Archive before archiving this card.')
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}`, 'PUT', { closed: true })
  },
})

const deleteCardAction = createAction({
  name: 'delete_card',
  displayName: 'Delete Card',
  description: 'Permanently delete one exact Trello card. Requires confirmation.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this card.')
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}`, 'DELETE')
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List comment actions on a Trello card.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    before: Property.ShortText({ displayName: 'Before Action ID or Date', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/actions`, 'GET', compact({ filter: 'commentCard', limit: props.limit, before: props.before }))
  },
})

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to a Trello card.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/actions/comments`, 'POST', { text: props.text })
  },
})

const updateCommentAction = createAction({
  name: 'update_comment',
  displayName: 'Update Comment',
  description: 'Update a Trello card comment by action ID.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    actionId: Property.ShortText({ displayName: 'Comment Action ID', required: true }),
    text: Property.LongText({ displayName: 'Comment Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/actions/${encodeSegment(String(props.actionId))}/comments`, 'PUT', { text: props.text })
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete one exact Trello card comment by action ID. Requires confirmation.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    actionId: Property.ShortText({ displayName: 'Comment Action ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this comment.')
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/actions/${encodeSegment(String(props.actionId))}/comments`, 'DELETE')
  },
})

const listMembersAction = createAction({
  name: 'list_members',
  displayName: 'List Members',
  description: 'List board members or card members.',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    cardId: Property.ShortText({ displayName: 'Card ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.cardId) return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/members`)
    if (props.boardId) return trelloRequest(readAuth(context.auth), `/boards/${encodeSegment(String(props.boardId))}/members`)
    throw new Error('Provide either Board ID or Card ID.')
  },
})

const addMemberToCardAction = createAction({
  name: 'add_member_to_card',
  displayName: 'Add Member to Card',
  description: 'Add a Trello member to a card.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    memberId: Property.ShortText({ displayName: 'Member ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/idMembers`, 'POST', { value: props.memberId })
  },
})

const removeMemberFromCardAction = createAction({
  name: 'remove_member_from_card',
  displayName: 'Remove Member from Card',
  description: 'Remove a Trello member from a card.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    memberId: Property.ShortText({ displayName: 'Member ID', required: true }),
    confirmRemove: Property.Checkbox({ displayName: 'Confirm Remove', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmRemove, 'Enable Confirm Remove before removing this member from the card.')
    return trelloRequest(readAuth(context.auth), `/cards/${encodeSegment(String(props.cardId))}/idMembers/${encodeSegment(String(props.memberId))}`, 'DELETE')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Trello webhook for a board, card, member, or organization model.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({ displayName: 'Model ID', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return trelloRequest(readAuth(context.auth), '/webhooks', 'POST', compact({ idModel: props.modelId, callbackURL: props.callbackUrl, description: props.description }))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete one exact Trello webhook. Requires confirmation.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    requireConfirm(props.confirmDelete, 'Enable Confirm Delete before deleting this webhook.')
    return trelloRequest(readAuth(context.auth), `/webhooks/${encodeSegment(String(props.webhookId))}`, 'DELETE')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Trello REST API call. DELETE requests require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /1, such as /cards/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm DELETE', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.method === 'DELETE') requireConfirm(props.confirmDelete, 'Enable Confirm DELETE before sending a DELETE request.')
    return trelloRequest(readAuth(context.auth), String(props.path), String(props.method), objectValue(props.query), objectValue(props.body))
  },
})

const cardChangedTrigger = createTrigger({
  name: 'new_or_updated_card',
  displayName: 'New or Updated Card',
  description: 'Poll cards on a Trello board or list and emit created or changed cards after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    listId: Property.ShortText({ displayName: 'List ID', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', required: false, defaultValue: 'open' }),
  },
  sampleData: { id: 'card-id', name: 'Prepare launch board', dateLastActivity: '2026-06-21T10:00:00.000Z', _change_type: 'updated' },
  async onEnable(context) {
    await context.store.put('cardState', {})
  },
  async onDisable(context) {
    await context.store.delete('cardState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
    const props = ctx.propsValue
    const data = props.listId
      ? await trelloRequest(readAuth(ctx.auth), `/lists/${encodeSegment(String(props.listId))}/cards`, 'GET', compact({ filter: props.filter ?? 'open' }))
      : await trelloRequest(readAuth(ctx.auth), `/boards/${encodeSegment(String(props.boardId))}/cards`, 'GET', compact({ filter: props.filter ?? 'open' }))
    return emitChanges(ctx.store, 'cardState', recordsFrom(data), 'trello:card')
  },
})

const commentChangedTrigger = createTrigger({
  name: 'new_or_updated_comment',
  displayName: 'New or Updated Comment',
  description: 'Poll Trello comment actions on a board or card and emit new comments after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: false }),
    cardId: Property.ShortText({ displayName: 'Card ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'action-id', type: 'commentCard', date: '2026-06-21T10:00:00.000Z', _change_type: 'created' },
  async onEnable(context) {
    await context.store.put('commentState', {})
  },
  async onDisable(context) {
    await context.store.delete('commentState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: JsonObject; store: Store }
    const props = ctx.propsValue
    const path = props.cardId ? `/cards/${encodeSegment(String(props.cardId))}/actions` : `/boards/${encodeSegment(String(props.boardId))}/actions`
    const data = await trelloRequest(readAuth(ctx.auth), path, 'GET', compact({ filter: 'commentCard', limit: props.limit ?? 50 }))
    return emitChanges(ctx.store, 'commentState', recordsFrom(data), 'trello:comment')
  },
})

export const trello = createPiece({
  displayName: 'Trello',
  description: 'Manage Trello boards, lists, cards, comments, members, and webhooks through the official REST API.',
  logoUrl: 'https://weavz.io/integrations/trello.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: trelloAuth,
  actions: [
    listBoardsAction,
    getBoardAction,
    searchAction,
    listListsAction,
    createListAction,
    updateListAction,
    listCardsAction,
    getCardAction,
    createCardAction,
    updateCardAction,
    moveCardAction,
    archiveCardAction,
    deleteCardAction,
    listCommentsAction,
    addCommentAction,
    updateCommentAction,
    deleteCommentAction,
    listMembersAction,
    addMemberToCardAction,
    removeMemberFromCardAction,
    createWebhookAction,
    deleteWebhookAction,
    customApiCallAction,
  ],
  triggers: [cardChangedTrigger, commentChangedTrigger],
})
