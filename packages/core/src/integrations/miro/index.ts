import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type MiroBody = Record<string, unknown> | unknown[]

type MiroAuthShape = {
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
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

const BASE_URL = 'https://api.miro.com/v2'

function miroToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as MiroAuthShape | undefined
  const token = value?.props?.access_token
    ?? value?.props?.accessToken
    ?? value?.props?.secret_text
    ?? value?.access_token
    ?? value?.accessToken
    ?? value?.secret_text
  if (!token) throw new Error('Miro access token is missing.')
  return token
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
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

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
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

async function miroRequest(
  accessToken: string,
  path: string,
  method = 'GET',
  body?: MiroBody,
  queryParams?: Record<string, unknown>,
) {
  if (!path.startsWith('/')) throw new Error('Miro API path must start with /')
  const hasBody = body !== undefined && method !== 'GET'
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Miro API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function boardItems(data: unknown): Record<string, unknown>[] {
  const object = objectValue(data)
  const values = Array.isArray(object?.data) ? object.data : Array.isArray(object?.items) ? object.items : []
  return values.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
}

function boardRecords(data: unknown): Record<string, unknown>[] {
  const object = objectValue(data)
  const values = Array.isArray(object?.data) ? object.data : Array.isArray(object?.boards) ? object.boards : []
  return values.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(record.id ?? record.uuid ?? record.viewLink ?? record.name ?? fallback)
}

function recordVersion(record: Record<string, unknown>): string {
  const data = objectValue(record.data)
  const position = objectValue(record.position)
  const geometry = objectValue(record.geometry)
  const marker = record.modifiedAt
    ?? record.modified_at
    ?? record.updatedAt
    ?? record.updated_at
    ?? record.createdAt
    ?? record.created_at
    ?? data?.content
    ?? data?.title
    ?? record.name
    ?? record.title
    ?? position?.x
    ?? geometry?.width
  return String(marker ?? JSON.stringify(record))
}

async function pollingChanges(
  store: PollingStore,
  storeKey: string,
  records: Record<string, unknown>[],
  dedupePrefix: string,
) {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: Record<string, unknown>[] = []
  records.forEach((record, index) => {
    const id = recordId(record, String(index))
    const version = recordVersion(record)
    const prior = previous[id]
    nextState[id] = version
    if (!hasValue(prior) || prior !== version) {
      changed.push({
        ...record,
        _change_type: hasValue(prior) ? 'updated' : 'created',
        _dedupe_key: `${dedupePrefix}:${id}:${version}`,
      })
    }
  })
  await store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

const listBoardsAction = createAction({
  name: 'list_boards',
  displayName: 'List Boards',
  description: 'List boards accessible to the connected Miro user with cursor pagination',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; cursor?: string; queryParams?: Record<string, unknown> }
    return miroRequest(miroToken(context.auth), '/boards', 'GET', undefined, {
      ...objectValue(props.queryParams),
      limit: props.limit ?? 20,
      cursor: props.cursor,
    })
  },
})

const getBoardAction = createAction({
  name: 'get_board',
  displayName: 'Get Board',
  description: 'Get a specific Miro board by ID',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
  },
  async run(context) {
    const { boardId } = context.propsValue as unknown as { boardId: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(boardId)}`)
  },
})

const createBoardAction = createAction({
  name: 'create_board',
  displayName: 'Create Board',
  description: 'Create a Miro board with optional description, policy, team, and project/space',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    projectId: Property.ShortText({ displayName: 'Project / Space ID', required: false }),
    policy: Property.Json({ displayName: 'Policy', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; description?: string; teamId?: string; projectId?: string; policy?: Record<string, unknown> }
    return miroRequest(miroToken(context.auth), '/boards', 'POST', cleanBody({
      name: props.name,
      description: props.description,
      teamId: props.teamId,
      projectId: props.projectId,
      policy: objectValue(props.policy),
    }))
  },
})

const updateBoardAction = createAction({
  name: 'update_board',
  displayName: 'Update Board',
  description: 'Update board name, description, sharing policy, team, or project/space',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    payload: Property.Json({ displayName: 'Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; payload: Record<string, unknown> }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}`, 'PATCH', props.payload)
  },
})

const deleteBoardAction = createAction({
  name: 'delete_board',
  displayName: 'Delete Board',
  description: 'Delete a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
  },
  async run(context) {
    const { boardId } = context.propsValue as unknown as { boardId: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(boardId)}`, 'DELETE')
  },
})

const listBoardMembersAction = createAction({
  name: 'list_board_members',
  displayName: 'List Board Members',
  description: 'List members of a Miro board with offset pagination',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; limit?: number; offset?: number }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/members`, 'GET', undefined, {
      limit: props.limit ?? 20,
      offset: props.offset,
    })
  },
})

const shareBoardAction = createAction({
  name: 'share_board',
  displayName: 'Share Board',
  description: 'Invite up to 20 members to a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    emails: Property.Array({ displayName: 'Emails', required: true }),
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: false,
      defaultValue: 'commenter',
      options: {
        options: [
          { label: 'Viewer', value: 'viewer' },
          { label: 'Commenter', value: 'commenter' },
          { label: 'Editor', value: 'editor' },
          { label: 'Co-owner', value: 'coowner' },
          { label: 'Owner', value: 'owner' },
        ],
      },
    }),
    message: Property.LongText({ displayName: 'Message', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; emails: string[]; role?: string; message?: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/members`, 'POST', cleanBody({
      emails: props.emails,
      role: props.role || 'commenter',
      message: props.message,
    }))
  },
})

const updateBoardMemberAction = createAction({
  name: 'update_board_member',
  displayName: 'Update Board Member',
  description: 'Update a board member role',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    memberId: Property.ShortText({ displayName: 'Board Member ID', required: true }),
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: true,
      options: {
        options: [
          { label: 'Viewer', value: 'viewer' },
          { label: 'Commenter', value: 'commenter' },
          { label: 'Editor', value: 'editor' },
          { label: 'Co-owner', value: 'coowner' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; memberId: string; role: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/members/${encodeSegment(props.memberId)}`, 'PATCH', {
      role: props.role,
    })
  },
})

const removeBoardMemberAction = createAction({
  name: 'remove_board_member',
  displayName: 'Remove Board Member',
  description: 'Remove a member from a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    memberId: Property.ShortText({ displayName: 'Board Member ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; memberId: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/members/${encodeSegment(props.memberId)}`, 'DELETE')
  },
})

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Board Items',
  description: 'List items on a board with cursor pagination and optional item type filtering',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    type: Property.ShortText({ displayName: 'Item Type', description: 'Examples: sticky_note, shape, image, text, frame, card, connector.', required: false }),
    parent_item_id: Property.ShortText({ displayName: 'Parent Item ID', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; limit?: number; type?: string; parent_item_id?: string; cursor?: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/items`, 'GET', undefined, {
      limit: props.limit ?? 50,
      type: props.type,
      parent_item_id: props.parent_item_id,
      cursor: props.cursor,
    })
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get a specific item on a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; itemId: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/items/${encodeSegment(props.itemId)}`)
  },
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Update an item by sending the Miro item payload for its type',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    payload: Property.Json({ displayName: 'Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; itemId: string; payload: Record<string, unknown> }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/items/${encodeSegment(props.itemId)}`, 'PATCH', props.payload)
  },
})

const deleteItemAction = createAction({
  name: 'delete_item',
  displayName: 'Delete Item',
  description: 'Delete an item from a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; itemId: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/items/${encodeSegment(props.itemId)}`, 'DELETE')
  },
})

function createBoardItemAction(name: string, displayName: string, endpoint: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
      payload: Property.Json({ displayName: 'Payload', description: `Raw payload accepted by POST /boards/{board_id}/${endpoint}.`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { boardId: string; payload: Record<string, unknown> }
      return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/${endpoint}`, 'POST', props.payload)
    },
  })
}

const createStickyNoteAction = createAction({
  name: 'create_sticky_note',
  displayName: 'Create Sticky Note',
  description: 'Create a sticky note on a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    color: Property.StaticDropdown({
      displayName: 'Color',
      required: false,
      defaultValue: 'yellow',
      options: {
        options: [
          { label: 'Yellow', value: 'yellow' },
          { label: 'Blue', value: 'blue' },
          { label: 'Green', value: 'green' },
          { label: 'Pink', value: 'pink' },
          { label: 'Orange', value: 'orange' },
          { label: 'Red', value: 'red' },
        ],
      },
    }),
    position: Property.Json({ displayName: 'Position', required: false }),
    geometry: Property.Json({ displayName: 'Geometry', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; content: string; color?: string; position?: Record<string, unknown>; geometry?: Record<string, unknown> }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/sticky_notes`, 'POST', cleanBody({
      data: { content: props.content, shape: 'square' },
      style: { fillColor: props.color ?? 'yellow' },
      position: objectValue(props.position),
      geometry: objectValue(props.geometry),
    }))
  },
})

const createShapeAction = createBoardItemAction('create_shape', 'Create Shape', 'shapes', 'Create a shape item on a board')
const createTextAction = createBoardItemAction('create_text', 'Create Text', 'texts', 'Create a text item on a board')
const createFrameAction = createBoardItemAction('create_frame', 'Create Frame', 'frames', 'Create a frame item on a board')
const createCardAction = createBoardItemAction('create_card', 'Create Card', 'cards', 'Create a card item on a board')
const createImageAction = createBoardItemAction('create_image', 'Create Image', 'images', 'Create an image item from a URL or data URL payload')
const createConnectorAction = createBoardItemAction('create_connector', 'Create Connector', 'connectors', 'Create a connector between two board items')
const createGroupAction = createBoardItemAction('create_group', 'Create Group', 'groups', 'Create a group from existing board items')

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List tags on a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; limit?: number; cursor?: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/tags`, 'GET', undefined, {
      limit: props.limit ?? 50,
      cursor: props.cursor,
    })
  },
})

const createTagAction = createAction({
  name: 'create_tag',
  displayName: 'Create Tag',
  description: 'Create a tag on a Miro board',
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    fillColor: Property.ShortText({ displayName: 'Fill Color', description: 'Miro-supported tag color such as red, light_green, or violet.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { boardId: string; title: string; fillColor?: string }
    return miroRequest(miroToken(context.auth), `/boards/${encodeSegment(props.boardId)}/tags`, 'POST', cleanBody({
      title: props.title,
      fillColor: props.fillColor,
    }))
  },
})

const createBoardExportJobAction = createAction({
  name: 'create_board_export_job',
  displayName: 'Create Board Export Job',
  description: 'Create an Enterprise board export job for SVG, HTML, or PDF output',
  requireAuth: true,
  props: {
    orgId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'UUID idempotency request ID required by Miro.', required: true }),
    boardIds: Property.Array({ displayName: 'Board IDs', required: true }),
    boardFormat: Property.StaticDropdown({
      displayName: 'Board Format',
      required: false,
      defaultValue: 'SVG',
      options: { options: [{ label: 'SVG', value: 'SVG' }, { label: 'HTML', value: 'HTML' }, { label: 'PDF', value: 'PDF' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orgId: string; requestId: string; boardIds: string[]; boardFormat?: string }
    return miroRequest(miroToken(context.auth), `/orgs/${encodeSegment(props.orgId)}/boards/export/jobs`, 'POST', {
      boardIds: props.boardIds,
      boardFormat: props.boardFormat || 'SVG',
    }, {
      request_id: props.requestId,
    })
  },
})

const getBoardExportJobAction = createAction({
  name: 'get_board_export_job',
  displayName: 'Get Board Export Job',
  description: 'Get an Enterprise board export job status',
  requireAuth: true,
  props: {
    orgId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orgId: string; jobId: string }
    return miroRequest(miroToken(context.auth), `/orgs/${encodeSegment(props.orgId)}/boards/export/jobs/${encodeSegment(props.jobId)}`)
  },
})

const getBoardExportJobResultsAction = createAction({
  name: 'get_board_export_job_results',
  displayName: 'Get Board Export Job Results',
  description: 'Get signed result links for an Enterprise board export job',
  requireAuth: true,
  props: {
    orgId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orgId: string; jobId: string }
    return miroRequest(miroToken(context.auth), `/orgs/${encodeSegment(props.orgId)}/boards/export/jobs/${encodeSegment(props.jobId)}/results`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Miro REST API v2',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path such as /boards/{board_id}. Must start with /.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; body?: MiroBody; queryParams?: Record<string, unknown> }
    return miroRequest(miroToken(context.auth), props.path, props.method, props.body, objectValue(props.queryParams))
  },
})

const boardChangedTrigger = createTrigger({
  name: 'new_or_updated_board',
  displayName: 'New or Updated Board',
  description: 'Poll accessible Miro boards and emit created or changed boards after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    queryParams: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  sampleData: { id: 'board-1', name: 'Workshop Board', modifiedAt: '2026-06-08T10:00:00Z' },
  async onEnable(context) {
    await context.store.put('boardState', {})
  },
  async onDisable(context) {
    await context.store.delete('boardState')
  },
  async run(context) {
    const ctx = context as unknown as { auth: unknown; propsValue: { limit?: number; queryParams?: Record<string, unknown> }; store: PollingStore }
    const data = await miroRequest(miroToken(ctx.auth), '/boards', 'GET', undefined, {
      ...objectValue(ctx.propsValue.queryParams),
      limit: ctx.propsValue.limit ?? 20,
    })
    return pollingChanges(ctx.store, 'boardState', boardRecords(data), 'miro:board')
  },
})

const itemChangedTrigger = createTrigger({
  name: 'new_or_updated_board_item',
  displayName: 'New or Updated Board Item',
  description: 'Poll Miro board items and emit created or changed items after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    boardId: Property.ShortText({ displayName: 'Board ID', required: true }),
    type: Property.ShortText({ displayName: 'Item Type', required: false }),
    parent_item_id: Property.ShortText({ displayName: 'Parent Item ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'item-1', type: 'sticky_note', data: { content: 'Follow up' } },
  async onEnable(context) {
    await context.store.put('itemState', {})
  },
  async onDisable(context) {
    await context.store.delete('itemState')
  },
  async run(context) {
    const ctx = context as unknown as {
      auth: unknown
      propsValue: { boardId: string; type?: string; parent_item_id?: string; limit?: number }
      store: PollingStore
    }
    const storeKey = `itemState:${ctx.propsValue.boardId}:${ctx.propsValue.type || 'all'}:${ctx.propsValue.parent_item_id || 'root'}`
    const data = await miroRequest(miroToken(ctx.auth), `/boards/${encodeSegment(ctx.propsValue.boardId)}/items`, 'GET', undefined, {
      type: ctx.propsValue.type,
      parent_item_id: ctx.propsValue.parent_item_id,
      limit: ctx.propsValue.limit ?? 50,
    })
    return pollingChanges(ctx.store, storeKey, boardItems(data), 'miro:item')
  },
})

export const miro = createPiece({
  displayName: 'Miro',
  description: 'Visual collaboration platform for boards, items, members, tags, and Enterprise exports',
  logoUrl: 'https://cdn.activepieces.com/pieces/miro.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Miro account',
    required: true,
    authUrl: 'https://miro.com/oauth/authorize',
    tokenUrl: 'https://api.miro.com/v1/oauth/token',
    scope: ['boards:read', 'boards:write', 'boards:export'],
  }),
  actions: [
    listBoardsAction,
    getBoardAction,
    createBoardAction,
    updateBoardAction,
    deleteBoardAction,
    listBoardMembersAction,
    shareBoardAction,
    updateBoardMemberAction,
    removeBoardMemberAction,
    listItemsAction,
    getItemAction,
    updateItemAction,
    deleteItemAction,
    createStickyNoteAction,
    createShapeAction,
    createTextAction,
    createFrameAction,
    createCardAction,
    createImageAction,
    createConnectorAction,
    createGroupAction,
    listTagsAction,
    createTagAction,
    createBoardExportJobAction,
    getBoardExportJobAction,
    getBoardExportJobResultsAction,
    customApiCallAction,
  ],
  triggers: [
    boardChangedTrigger,
    itemChangedTrigger,
  ],
})
