import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.classdojo.com/api'

async function classdojoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ClassDojo API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listClassesAction = createAction({
  name: 'list_classes',
  displayName: 'List Classes',
  description: 'List all classes the authenticated teacher has access to',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = context.auth as unknown as string
    return classdojoRequest(token, '/classes')
  },
})

const listStudentsAction = createAction({
  name: 'list_students',
  displayName: 'List Students',
  description: 'List all students in a specific class',
  requireAuth: true,
  props: {
    classId: Property.ShortText({ displayName: 'Class ID', required: true }),
  },
  async run(context) {
    const { classId } = context.propsValue as unknown as { classId: string }
    const token = context.auth as unknown as string
    return classdojoRequest(token, `/classes/${classId}/students`)
  },
})

const postStoryAction = createAction({
  name: 'post_story',
  displayName: 'Post Story',
  description: 'Post a story update to a class storyline',
  requireAuth: true,
  props: {
    classId: Property.ShortText({ displayName: 'Class ID', required: true }),
    body: Property.LongText({ displayName: 'Message', description: 'The text content of the story post', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Post Type',
      required: false,
      defaultValue: 'text',
      options: {
        options: [
          { label: 'Text', value: 'text' },
          { label: 'Announcement', value: 'announcement' },
        ],
      },
    }),
  },
  async run(context) {
    const { classId, body: message, type } = context.propsValue as unknown as {
      classId: string; body: string; type?: string
    }
    const token = context.auth as unknown as string
    return classdojoRequest(token, `/classes/${classId}/story`, 'POST', {
      body: message,
      type: type ?? 'text',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ClassDojo API',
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
    return classdojoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const classdojo = createPiece({
  displayName: 'ClassDojo',
  description: 'Classroom management and parent-teacher communication platform for K-12 education',
  logoUrl: 'https://weavz.io/integrations/classdojo.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your ClassDojo API token',
    required: true,
  }),
  actions: [listClassesAction, listStudentsAction, postStoryAction, customApiCallAction],
  triggers: [],
})
