import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type GuruAuth = {
  username?: string
  password?: string
  props?: {
    username?: string
    password?: string
  }
}

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.getguru.com/api/v1'

function authHeader(auth: unknown): string {
  const value = (auth ?? {}) as GuruAuth
  const username = value.props?.username ?? value.username
  const token = value.props?.password ?? value.password
  if (!username || !token) throw new Error('Guru username or collection ID and API token are required.')
  return `Basic ${btoa(`${username}:${token}`)}`
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => {
    if (!hasValue(value)) return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) query.append(key, String(item))
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

async function guruRequest(auth: unknown, path: string, init: RequestInit = {}, queryParams?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Guru API path must start with /.')
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    ...init,
    headers: {
      Authorization: authHeader(auth),
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Guru API error (${response.status}): ${text || response.statusText}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listCollectionsAction = createAction({
  name: 'list_collections',
  displayName: 'List Collections',
  description: 'List Guru collections accessible to the authenticated token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return guruRequest(context.auth, '/collections')
  },
})

const searchCardsAction = createAction({
  name: 'search_cards',
  displayName: 'Search Cards',
  description: 'Search Guru cards using Guru Query Language.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Guru Query Language text.', required: true }),
    showArchived: Property.Checkbox({ displayName: 'Show Archived', required: false, defaultValue: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { query, showArchived, maxResults } = context.propsValue as { query: string; showArchived?: boolean; maxResults?: number }
    return guruRequest(context.auth, '/search/query', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        query,
        showArchived: Boolean(showArchived),
        maxResults: maxResults ?? 25,
      })),
    })
  },
})

const getCardAction = createAction({
  name: 'get_card',
  displayName: 'Get Card',
  description: 'Get one Guru card with extended details.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
  },
  async run(context) {
    const { cardId } = context.propsValue as { cardId: string }
    return guruRequest(context.auth, `/cards/${encodeURIComponent(cardId)}/extended`)
  },
})

const createCardAction = createAction({
  name: 'create_card',
  displayName: 'Create Card',
  description: 'Create a Guru card. Requires a user token with write access.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: true }),
    shareStatus: Property.StaticDropdown({
      displayName: 'Share Status',
      required: false,
      defaultValue: 'PRIVATE',
      options: { options: [
        { label: 'Private', value: 'PRIVATE' },
        { label: 'Team', value: 'TEAM' },
      ] },
    }),
    folderIds: Property.Array({ displayName: 'Folder IDs', required: false }),
    tagIds: Property.Array({ displayName: 'Tag IDs', required: false }),
  },
  async run(context) {
    const { title, content, collectionId, shareStatus, folderIds, tagIds } = context.propsValue as {
      title: string
      content: string
      collectionId: string
      shareStatus?: string
      folderIds?: string[]
      tagIds?: string[]
    }
    return guruRequest(context.auth, '/cards', {
      method: 'POST',
      body: JSON.stringify(compactObject({
        title,
        content,
        collection: { id: collectionId },
        shareStatus: shareStatus ?? 'PRIVATE',
        folderIds,
        tagIds,
      })),
    })
  },
})

const updateCardAction = createAction({
  name: 'update_card',
  displayName: 'Update Card',
  description: 'Update a Guru card. Requires a user token with write access.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    shareStatus: Property.StaticDropdown({
      displayName: 'Share Status',
      required: false,
      options: { options: [
        { label: 'Private', value: 'PRIVATE' },
        { label: 'Team', value: 'TEAM' },
      ] },
    }),
    tagIds: Property.Array({ displayName: 'Tag IDs', description: 'If supplied as an empty list, Guru removes existing tags.', required: false }),
  },
  async run(context) {
    const { cardId, title, content, shareStatus, tagIds } = context.propsValue as {
      cardId: string
      title: string
      content: string
      shareStatus?: string
      tagIds?: string[]
    }
    return guruRequest(context.auth, `/cards/${encodeURIComponent(cardId)}`, {
      method: 'PUT',
      body: JSON.stringify(compactObject({ title, content, shareStatus, tagIds })),
    })
  },
})

const deleteCardAction = createAction({
  name: 'delete_card',
  displayName: 'Delete Card',
  description: 'Delete a Guru card by ID. Requires a user token with write access.',
  requireAuth: true,
  props: {
    cardId: Property.ShortText({ displayName: 'Card ID', required: true }),
  },
  async run(context) {
    const { cardId } = context.propsValue as { cardId: string }
    return guruRequest(context.auth, `/cards/${encodeURIComponent(cardId)}`, { method: 'DELETE' })
  },
})

const askQuestionAction = createAction({
  name: 'ask_question',
  displayName: 'Ask Question',
  description: 'Ask Guru a question and receive an AI-generated answer with source records.',
  requireAuth: true,
  props: {
    question: Property.LongText({ displayName: 'Question', required: true }),
    assistantId: Property.ShortText({ displayName: 'Knowledge Assistant ID', required: false }),
  },
  async run(context) {
    const { question, assistantId } = context.propsValue as { question: string; assistantId?: string }
    return guruRequest(context.auth, '/answers', {
      method: 'POST',
      body: JSON.stringify(compactObject({ question, assistantId })),
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom call to the Guru REST API.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path starting with /, relative to /api/v1.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as { method: string; path: string; body?: JsonObject }
    return guruRequest(context.auth, path, {
      method,
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
  },
})

const cardChangedTrigger = createTrigger({
  name: 'card_changed',
  displayName: 'Card Changed',
  description: 'Receive Guru webhook events after configuring this Weavz webhook URL in Guru.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: {
    eventType: 'card.updated',
    card: { id: 'card-id', title: 'Security checklist' },
    occurredAt: '2026-06-21T00:00:00.000Z',
  },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const guru = createPiece({
  displayName: 'Guru',
  description: 'Enterprise AI knowledge base and verified company wiki',
  logoUrl: 'https://weavz.io/integrations/guru.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.BasicAuth({
    displayName: 'Guru API Token',
    description: 'Use your Guru email or collection ID as the username and the Guru API token as the password.',
    required: true,
    username: {
      displayName: 'Email or Collection ID',
      description: 'Use a user email for read/write tokens or a collection ID for collection tokens.',
    },
    password: {
      displayName: 'API Token',
      description: 'Guru user token or collection token.',
    },
  }),
  actions: [listCollectionsAction, searchCardsAction, getCardAction, createCardAction, updateCardAction, deleteCardAction, askQuestionAction, customApiCallAction],
  triggers: [cardChangedTrigger],
})
