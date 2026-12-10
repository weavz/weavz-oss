import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.loom.com/v1'

async function loomRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Loom API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listVideosAction = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List recordings in your Loom workspace',
  requireAuth: true,
  props: {
    page: Property.Number({
      displayName: 'Page',
      description: 'Page number for pagination',
      required: false,
      defaultValue: 1,
    }),
    perPage: Property.Number({
      displayName: 'Per Page',
      description: 'Number of results per page',
      required: false,
      defaultValue: 25,
    }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as unknown as { page?: number; perPage?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (perPage) params.set('per_page', String(perPage))
    return loomRequest(context.auth as unknown as string, `/recordings?${params}`)
  },
})

const getVideoAction = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get details for a specific Loom recording',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({
      displayName: 'Recording ID',
      description: 'The ID of the Loom recording',
      required: true,
    }),
  },
  async run(context) {
    const { recordingId } = context.propsValue as unknown as { recordingId: string }
    return loomRequest(context.auth as unknown as string, `/recordings/${recordingId}`)
  },
})

const updateVideoAction = createAction({
  name: 'update_video',
  displayName: 'Update Video',
  description: 'Update a Loom recording title or description',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({
      displayName: 'Recording ID',
      description: 'The ID of the Loom recording to update',
      required: true,
    }),
    title: Property.ShortText({
      displayName: 'Title',
      description: 'New title for the recording',
      required: false,
    }),
    description: Property.LongText({
      displayName: 'Description',
      description: 'New description for the recording',
      required: false,
    }),
  },
  async run(context) {
    const { recordingId, title, description } = context.propsValue as unknown as {
      recordingId: string; title?: string; description?: string
    }
    const body: Record<string, unknown> = {}
    if (title !== undefined) body.title = title
    if (description !== undefined) body.description = description
    return loomRequest(context.auth as unknown as string, `/recordings/${recordingId}`, 'PATCH', body)
  },
})

const deleteVideoAction = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete a Loom recording',
  requireAuth: true,
  props: {
    recordingId: Property.ShortText({
      displayName: 'Recording ID',
      description: 'The ID of the Loom recording to delete',
      required: true,
    }),
  },
  async run(context) {
    const { recordingId } = context.propsValue as unknown as { recordingId: string }
    const response = await fetch(`${BASE_URL}/recordings/${recordingId}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${context.auth as unknown as string}`,
      },
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Loom API error (${response.status}): ${error}`)
    }
    return { success: true, deletedRecordingId: recordingId }
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List folders in your Loom workspace',
  requireAuth: true,
  props: {},
  async run(context) {
    return loomRequest(context.auth as unknown as string, '/folders')
  },
})

export const loom = createPiece({
  displayName: 'Loom',
  description: 'Video messaging platform for recording and sharing screen recordings',
  logoUrl: 'https://cdn.activepieces.com/pieces/loom.png',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Loom developer API key',
    required: true,
  }),
  actions: [listVideosAction, getVideoAction, updateVideoAction, deleteVideoAction, listFoldersAction],
  triggers: [],
})
