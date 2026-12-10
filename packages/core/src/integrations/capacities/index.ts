import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.capacities.io'

async function capacitiesRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Capacities API error (${response.status}): ${text}`)
  return data
}

const spaceId = Property.ShortText({ displayName: 'Space ID', required: true })

const listSpaces = createAction({
  name: 'list_spaces',
  displayName: 'List Spaces',
  description: 'List Capacities spaces.',
  requireAuth: true,
  props: {},
  async run(context) {
    return capacitiesRequest(context.auth as unknown as string, '/spaces')
  },
})

const getSpaceInfo = createAction({
  name: 'get_space_info',
  displayName: 'Get Space Info',
  description: 'Get object and tag metadata for a Capacities space.',
  requireAuth: true,
  props: { spaceId },
  async run(context) {
    const { spaceId } = context.propsValue as unknown as { spaceId: string }
    return capacitiesRequest(context.auth as unknown as string, `/space-info?spaceid=${encodeURIComponent(spaceId)}`)
  },
})

const lookupContent = createAction({
  name: 'lookup_content',
  displayName: 'Lookup Content',
  description: 'Search Capacities content by term.',
  requireAuth: true,
  props: {
    spaceId,
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { spaceId: string; searchTerm: string }
    return capacitiesRequest(context.auth as unknown as string, '/lookup', 'POST', props)
  },
})

const saveWeblink = createAction({
  name: 'save_weblink',
  displayName: 'Save Weblink',
  description: 'Save a URL into Capacities.',
  requireAuth: true,
  props: {
    spaceId,
    url: Property.ShortText({ displayName: 'URL', required: true }),
    titleOverwrite: Property.ShortText({ displayName: 'Title Override', required: false }),
    descriptionOverwrite: Property.LongText({ displayName: 'Description Override', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    mdText: Property.LongText({ displayName: 'Markdown Text', required: false }),
  },
  async run(context) {
    return capacitiesRequest(context.auth as unknown as string, '/save-weblink', 'POST', context.propsValue as unknown as Record<string, unknown>)
  },
})

const saveToDailyNote = createAction({
  name: 'save_to_daily_note',
  displayName: 'Save To Daily Note',
  description: 'Append markdown to a Capacities daily note.',
  requireAuth: true,
  props: {
    spaceId,
    mdText: Property.LongText({ displayName: 'Markdown Text', required: true }),
    origin: Property.ShortText({ displayName: 'Origin', required: false }),
    noTimeStamp: Property.Checkbox({ displayName: 'No Timestamp', required: false }),
  },
  async run(context) {
    return capacitiesRequest(context.auth as unknown as string, '/save-to-daily-note', 'POST', context.propsValue as unknown as Record<string, unknown>)
  },
})

export const capacities = createPiece({
  displayName: 'Capacities',
  description: 'Capture web links, daily notes, spaces, and lookup results from Capacities.',
  logoUrl: 'https://weavz.io/integrations/capacities.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Capacities API token from the desktop app settings.',
    required: true,
  }),
  actions: [listSpaces, getSpaceInfo, lookupContent, saveWeblink, saveToDailyNote],
  triggers: [],
})
