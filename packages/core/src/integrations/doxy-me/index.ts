import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.doxy.me/v1'

async function doxyRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Doxy.me API error (${response.status}): ${error}`)
  }
  return response.json()
}

const createRoomAction = createAction({
  name: 'create_room',
  displayName: 'Create Room',
  description: 'Create a new telehealth room in Doxy.me',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Room Name', description: 'Display name for the room', required: true }),
    slug: Property.ShortText({ displayName: 'Room Slug', description: 'URL-friendly room identifier', required: false }),
    waitingRoomEnabled: Property.Checkbox({ displayName: 'Enable Waiting Room', required: false, defaultValue: true }),
  },
  async run(context) {
    const { name, slug, waitingRoomEnabled } = context.propsValue as unknown as {
      name: string; slug?: string; waitingRoomEnabled?: boolean
    }
    const roomData: Record<string, unknown> = {
      name,
      waiting_room_enabled: waitingRoomEnabled !== false,
    }
    if (slug) roomData.slug = slug
    return doxyRequest(context.auth as unknown as string, '/rooms', 'POST', roomData)
  },
})

const getRoomAction = createAction({
  name: 'get_room',
  displayName: 'Get Room',
  description: 'Get details of a specific telehealth room',
  requireAuth: true,
  props: {
    roomId: Property.ShortText({ displayName: 'Room ID', required: true }),
  },
  async run(context) {
    const { roomId } = context.propsValue as unknown as { roomId: string }
    return doxyRequest(context.auth as unknown as string, `/rooms/${roomId}`)
  },
})

const listRoomsAction = createAction({
  name: 'list_rooms',
  displayName: 'List Rooms',
  description: 'List all telehealth rooms in your Doxy.me account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    params.set('offset', String(offset ?? 0))
    return doxyRequest(context.auth as unknown as string, `/rooms?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Doxy.me API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return doxyRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const doxyMe = createPiece({
  displayName: 'Doxy.me',
  description: 'HIPAA-compliant telemedicine platform for virtual healthcare visits',
  logoUrl: 'https://weavz.io/integrations/doxy-me.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Doxy.me API key',
    required: true,
  }),
  actions: [createRoomAction, getRoomAction, listRoomsAction, customApiCallAction],
  triggers: [],
})
