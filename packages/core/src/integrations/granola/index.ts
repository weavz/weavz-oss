import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type GranolaAuth = {
  apiKey: string
  apiBaseUrl?: string
}

type GranolaContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

const API_BASE_URL = 'https://public-api.granola.ai/v1'

const authMarkdown = `
## Granola setup

Create a Granola API key in Granola Settings > Integrations. The public API is read-only and returns notes that have generated AI summaries and transcripts.

Grant Personal notes, Public notes, or both scopes depending on the notes this connection should access.
`

export const granolaAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Granola API key, usually starting with grn_.',
      required: true,
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Optional override. Defaults to https://public-api.granola.ai/v1.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await granolaRequest(getAuth(auth), '/notes', { page_size: 1 })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Granola credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): GranolaAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: GranolaAuth }).props
    : auth as GranolaAuth | undefined
  if (!value?.apiKey) throw new Error('Granola API key is required.')
  return value
}

function apiBaseUrl(auth: GranolaAuth): string {
  return (auth.apiBaseUrl || API_BASE_URL).replace(/\/+$/, '')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    query.set(key, String(value))
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    cleaned[key] = value
  }
  return cleaned
}

function pageSize(value: unknown): number | undefined {
  if (!hasValue(value)) return undefined
  const number = Number(value)
  if (!Number.isFinite(number)) return undefined
  return Math.max(1, Math.min(30, Math.trunc(number)))
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

async function granolaRequest(auth: GranolaAuth, path: string, queryParams?: Record<string, unknown>) {
  if (!path.startsWith('/')) throw new Error('Granola API path must start with /')
  const response = await fetch(`${apiBaseUrl(auth)}${appendQuery(path, queryParams)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Granola API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function noteQuery(props: Record<string, unknown>) {
  return cleanObject({
    created_after: props.createdAfter,
    created_before: props.createdBefore,
    updated_after: props.updatedAfter,
    folder_id: props.folderId,
    cursor: props.cursor,
    page_size: pageSize(props.pageSize),
  })
}

function notesArray(value: unknown): Record<string, unknown>[] {
  const object = objectValue(value)
  const notes = Array.isArray(object?.notes) ? object.notes : []
  return notes.filter((note): note is Record<string, unknown> => Boolean(objectValue(note)))
}

function foldersArray(value: unknown): Record<string, unknown>[] {
  const object = objectValue(value)
  const folders = Array.isArray(object?.folders) ? object.folders : []
  return folders.filter((folder): folder is Record<string, unknown> => Boolean(objectValue(folder)))
}

function responseCursor(value: unknown): string | undefined {
  const object = objectValue(value)
  return typeof object?.cursor === 'string' ? object.cursor : undefined
}

function hasMore(value: unknown): boolean {
  return objectValue(value)?.hasMore === true
}

async function listNotePages(auth: GranolaAuth, props: Record<string, unknown>, maxPages: number) {
  const all: Record<string, unknown>[] = []
  let cursor = typeof props.cursor === 'string' ? props.cursor : undefined
  let lastResponse: unknown

  for (let page = 0; page < maxPages; page += 1) {
    const response = await granolaRequest(auth, '/notes', noteQuery({ ...props, cursor }))
    lastResponse = response
    all.push(...notesArray(response))
    if (!hasMore(response)) break
    cursor = responseCursor(response)
    if (!cursor) break
  }

  return {
    notes: all,
    cursor: responseCursor(lastResponse),
    hasMore: hasMore(lastResponse),
  }
}

function dedupeId(item: Record<string, unknown>): string {
  return String(item.id ?? item.note_id ?? item.folder_id ?? item.web_url ?? JSON.stringify(item))
}

function noteCreatedAt(note: Record<string, unknown>): string {
  return String(note.created_at ?? note.createdAt ?? note.updated_at ?? '')
}

function noteUpdatedAt(note: Record<string, unknown>): string {
  return String(note.updated_at ?? note.updatedAt ?? note.created_at ?? '')
}

function folderMarker(folder: Record<string, unknown>): string {
  return JSON.stringify({
    name: folder.name,
    title: folder.title,
    parent_folder_id: folder.parent_folder_id,
    note_count: folder.note_count,
  })
}

async function pollItems(
  context: GranolaContext,
  storeKey: string,
  currentItems: Record<string, unknown>[],
  marker: (item: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = dedupeId(item)
    const itemMarker = marker(item)
    next[id] = itemMarker
    if (previous[id] && previous[id] !== itemMarker) {
      events.push({ ...item, _dedupe_key: `${dedupePrefix}:${id}:${itemMarker}` })
    }
  }

  await context.store.put(storeKey, next)
  return Object.keys(previous).length === 0 ? [] : events
}

async function pollNewItems(
  context: GranolaContext,
  storeKey: string,
  currentItems: Record<string, unknown>[],
  marker: (item: Record<string, unknown>) => string,
  dedupePrefix: string,
) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: Record<string, unknown>[] = []

  for (const item of currentItems) {
    const id = dedupeId(item)
    const itemMarker = marker(item)
    next[id] = itemMarker
    if (!previous[id]) {
      events.push({ ...item, _dedupe_key: `${dedupePrefix}:${id}:${itemMarker}` })
    }
  }

  await context.store.put(storeKey, { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

const listNotesAction = createAction({
  name: 'list_notes',
  displayName: 'List Notes',
  description: 'List accessible Granola meeting notes with official filters and cursor pagination',
  requireAuth: true,
  props: {
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'Date or datetime.', required: false }),
    createdBefore: Property.ShortText({ displayName: 'Created Before', description: 'Date or datetime.', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'Date or datetime.', required: false }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 30.', required: false, defaultValue: 10 }),
  },
  async run(context) {
    return granolaRequest(getAuth(context.auth), '/notes', noteQuery(context.propsValue as Record<string, unknown>))
  },
})

const getNoteAction = createAction({
  name: 'get_note',
  displayName: 'Get Note',
  description: 'Retrieve a Granola meeting note by ID, optionally including transcript',
  requireAuth: true,
  props: {
    noteId: Property.ShortText({ displayName: 'Note ID', required: true }),
    includeTranscript: Property.Checkbox({ displayName: 'Include Transcript', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { noteId: string; includeTranscript?: boolean }
    return granolaRequest(getAuth(context.auth), `/notes/${encodeSegment(props.noteId)}`, props.includeTranscript ? { include: 'transcript' } : undefined)
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List accessible Granola folders with cursor pagination',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 30.', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return granolaRequest(getAuth(context.auth), '/folders', cleanObject({
      cursor: props.cursor,
      page_size: pageSize(props.pageSize),
    }))
  },
})

const searchNotesAction = createAction({
  name: 'search_notes',
  displayName: 'Search Notes',
  description: 'Search accessible notes locally across bounded pages from the official list/get note APIs',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    createdAfter: Property.ShortText({ displayName: 'Created After', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 30.', required: false, defaultValue: 10 }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 3 }),
    fetchDetails: Property.Checkbox({ displayName: 'Fetch Note Details', required: false }),
    includeTranscript: Property.Checkbox({ displayName: 'Include Transcript In Details', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as Record<string, unknown>
    const maxPages = Math.max(1, Math.min(10, Math.trunc(Number(props.maxPages ?? 3))))
    const listed = await listNotePages(auth, props, maxPages)
    const query = String(props.query).toLowerCase()
    const results: Record<string, unknown>[] = []

    for (const note of listed.notes) {
      const detail = props.fetchDetails
        ? objectValue(await granolaRequest(auth, `/notes/${encodeSegment(dedupeId(note))}`, props.includeTranscript ? { include: 'transcript' } : undefined)) ?? note
        : note
      const haystack = JSON.stringify(detail).toLowerCase()
      if (haystack.includes(query)) results.push(detail)
    }

    return {
      notes: results,
      searchedCount: listed.notes.length,
      cursor: listed.cursor,
      hasMore: listed.hasMore,
    }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Send a custom read-only GET request to Granola public API',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Path under the API base URL, for example /notes.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { path: string; queryParams?: Record<string, unknown> }
    return granolaRequest(getAuth(context.auth), props.path, objectValue(props.queryParams))
  },
})

const newNoteTrigger = createTrigger({
  name: 'new_note',
  displayName: 'New Note',
  description: 'Poll for newly available Granola notes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'Optional lower bound for API polling.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 3 }),
  },
  sampleData: { id: 'not_1d3tmYTlCICgjy', title: 'Quarterly review', created_at: '2026-01-27T15:30:00Z' },
  async onEnable(context) {
    await context.store.put('noteCreatedState', {})
  },
  async onDisable(context) {
    await context.store.delete('noteCreatedState')
  },
  async run(context) {
    const ctx = context as unknown as GranolaContext
    const props = ctx.propsValue
    const listed = await listNotePages(getAuth(ctx.auth), props, Math.max(1, Math.min(10, Number(props.maxPages ?? 3))))
    return pollNewItems(ctx, 'noteCreatedState', listed.notes, noteCreatedAt, 'granola-note-created')
  },
})

const updatedNoteTrigger = createTrigger({
  name: 'updated_note',
  displayName: 'Updated Note',
  description: 'Poll for Granola notes whose updated_at value changed',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'Optional lower bound for API polling.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 3 }),
  },
  sampleData: { id: 'not_1d3tmYTlCICgjy', title: 'Quarterly review', updated_at: '2026-01-27T16:45:00Z' },
  async onEnable(context) {
    await context.store.put('noteUpdatedState', {})
  },
  async onDisable(context) {
    await context.store.delete('noteUpdatedState')
  },
  async run(context) {
    const ctx = context as unknown as GranolaContext
    const props = ctx.propsValue
    const listed = await listNotePages(getAuth(ctx.auth), props, Math.max(1, Math.min(10, Number(props.maxPages ?? 3))))
    return pollItems(ctx, 'noteUpdatedState', listed.notes, noteUpdatedAt, 'granola-note-updated')
  },
})

const folderChangedTrigger = createTrigger({
  name: 'folder_changed',
  displayName: 'Folder Changed',
  description: 'Poll for new or changed Granola folders',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    maxPages: Property.Number({ displayName: 'Max Pages', required: false, defaultValue: 3 }),
  },
  sampleData: { id: 'fol_4y6LduVdwSKC27', name: 'Customer calls', parent_folder_id: null },
  async onEnable(context) {
    await context.store.put('folderState', {})
  },
  async onDisable(context) {
    await context.store.delete('folderState')
  },
  async run(context) {
    const ctx = context as unknown as GranolaContext
    const maxPages = Math.max(1, Math.min(10, Number(ctx.propsValue.maxPages ?? 3)))
    const folders: Record<string, unknown>[] = []
    let cursor: string | undefined

    for (let page = 0; page < maxPages; page += 1) {
      const response = await granolaRequest(getAuth(ctx.auth), '/folders', cleanObject({
        cursor,
        page_size: pageSize(ctx.propsValue.pageSize) ?? 30,
      }))
      folders.push(...foldersArray(response))
      if (!hasMore(response)) break
      cursor = responseCursor(response)
      if (!cursor) break
    }

    return pollItems(ctx, 'folderState', folders, folderMarker, 'granola-folder-changed')
  },
})

export const granola = createPiece({
  displayName: 'Granola',
  description: 'Read Granola meeting notes, transcripts, and folders from the official public API',
  logoUrl: 'https://cdn.activepieces.com/pieces/granola.png',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: granolaAuth,
  actions: [
    listNotesAction,
    getNoteAction,
    listFoldersAction,
    searchNotesAction,
    customApiCallAction,
  ],
  triggers: [
    newNoteTrigger,
    updatedNoteTrigger,
    folderChangedTrigger,
  ],
})
