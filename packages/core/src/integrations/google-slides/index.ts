import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const SLIDES_BASE = 'https://slides.googleapis.com/v1'
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function slidesRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${SLIDES_BASE}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Slides API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const getPresentationAction = createAction({
  name: 'get_presentation',
  displayName: 'Get Presentation',
  description: 'Get the metadata and content of a Google Slides presentation',
  requireAuth: true,
  props: {
    presentationId: Property.ShortText({ displayName: 'Presentation ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { presentationId } = context.propsValue as unknown as { presentationId: string }
    return slidesRequest(token, `/presentations/${presentationId}`)
  },
})

const createPresentationAction = createAction({
  name: 'create_presentation',
  displayName: 'Create Presentation',
  description: 'Create a new Google Slides presentation',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', description: 'Google Drive folder to create the presentation in (optional)', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { title, folderId } = context.propsValue as unknown as { title: string; folderId?: string }
    const presentation = await slidesRequest(token, '/presentations', 'POST', { title }) as { presentationId: string }
    // Move to folder if specified
    if (folderId && presentation.presentationId) {
      const response = await fetch(`${DRIVE_BASE}/files/${presentation.presentationId}?addParents=${encodeURIComponent(folderId)}&fields=id,parents`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      })
      if (!response.ok) {
        const error = await response.text()
        throw new Error(`Failed to move presentation to folder: ${error}`)
      }
    }
    return presentation
  },
})

const batchUpdateAction = createAction({
  name: 'batch_update',
  displayName: 'Batch Update',
  description: 'Apply a batch of updates to a presentation (add slides, insert text, replace shapes, etc.)',
  requireAuth: true,
  props: {
    presentationId: Property.ShortText({ displayName: 'Presentation ID', required: true }),
    requests: Property.Json({ displayName: 'Requests', description: 'Array of request objects (see Google Slides API batchUpdate)', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { presentationId, requests } = context.propsValue as unknown as { presentationId: string; requests: unknown[] }
    return slidesRequest(token, `/presentations/${presentationId}:batchUpdate`, 'POST', { requests })
  },
})

const getPageAction = createAction({
  name: 'get_page',
  displayName: 'Get Page',
  description: 'Get a specific page (slide) from a presentation',
  requireAuth: true,
  props: {
    presentationId: Property.ShortText({ displayName: 'Presentation ID', required: true }),
    pageObjectId: Property.ShortText({ displayName: 'Page Object ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { presentationId, pageObjectId } = context.propsValue as unknown as { presentationId: string; pageObjectId: string }
    return slidesRequest(token, `/presentations/${presentationId}/pages/${pageObjectId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Slides API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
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

export const googleSlides = createPiece({
  displayName: 'Google Slides',
  description: 'Create and edit presentations with Google Slides',
  logoUrl: 'https://weavz.io/integrations/google-slides.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/presentations',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    getPresentationAction,
    createPresentationAction,
    batchUpdateAction,
    getPageAction,
    customApiCallAction,
  ],
  triggers: [],
})
