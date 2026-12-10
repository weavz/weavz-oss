import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.schoology.com/v1'

type SchoologyAuth = { consumerKey: string; consumerSecret: string }

function generateNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let result = ''
  const array = new Uint8Array(32)
  crypto.getRandomValues(array)
  for (let i = 0; i < 32; i++) {
    result += chars[array[i] % chars.length]
  }
  return result
}

function percentEncode(str: string): string {
  return encodeURIComponent(str)
    .replace(/!/g, '%21')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A')
}

async function hmacSha1(key: string, data: string): Promise<string> {
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data))
  const bytes = new Uint8Array(signature)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

async function buildOAuthHeader(
  auth: SchoologyAuth,
  method: string,
  url: string,
): Promise<string> {
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const nonce = generateNonce()

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: auth.consumerKey,
    oauth_nonce: nonce,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: timestamp,
    oauth_version: '1.0',
  }

  const parsedUrl = new URL(url)
  const allParams: Record<string, string> = { ...oauthParams }
  parsedUrl.searchParams.forEach((value, key) => {
    allParams[key] = value
  })

  const sortedKeys = Object.keys(allParams).sort()
  const paramString = sortedKeys
    .map((key) => `${percentEncode(key)}=${percentEncode(allParams[key])}`)
    .join('&')

  const baseUrl = `${parsedUrl.origin}${parsedUrl.pathname}`
  const signatureBase = `${method.toUpperCase()}&${percentEncode(baseUrl)}&${percentEncode(paramString)}`
  const signingKey = `${percentEncode(auth.consumerSecret)}&`
  const signature = await hmacSha1(signingKey, signatureBase)

  oauthParams['oauth_signature'] = signature
  const headerParts = Object.entries(oauthParams)
    .map(([key, value]) => `${percentEncode(key)}="${percentEncode(value)}"`)
    .join(', ')

  return `OAuth realm="", ${headerParts}`
}

async function schoologyRequest(
  auth: SchoologyAuth,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const url = `${BASE_URL}${path}`
  const authHeader = await buildOAuthHeader(auth, method, url)

  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': authHeader,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Schoology API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCoursesAction = createAction({
  name: 'list_courses',
  displayName: 'List Courses',
  description: 'List all courses in the Schoology instance',
  requireAuth: true,
  props: {
    start: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { start, limit } = context.propsValue as unknown as { start?: number; limit?: number }
    const auth = context.auth as unknown as SchoologyAuth
    const params = new URLSearchParams()
    params.set('start', String(start ?? 0))
    params.set('limit', String(limit ?? 20))
    return schoologyRequest(auth, `/courses?${params}`)
  },
})

const listSectionsAction = createAction({
  name: 'list_sections',
  displayName: 'List Sections',
  description: 'List all sections for a specific course',
  requireAuth: true,
  props: {
    courseId: Property.ShortText({ displayName: 'Course ID', required: true }),
    start: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { courseId, start, limit } = context.propsValue as unknown as { courseId: string; start?: number; limit?: number }
    const auth = context.auth as unknown as SchoologyAuth
    const params = new URLSearchParams()
    params.set('start', String(start ?? 0))
    params.set('limit', String(limit ?? 20))
    return schoologyRequest(auth, `/courses/${courseId}/sections?${params}`)
  },
})

const listAssignmentsAction = createAction({
  name: 'list_assignments',
  displayName: 'List Assignments',
  description: 'List all assignments for a course section',
  requireAuth: true,
  props: {
    sectionId: Property.ShortText({ displayName: 'Section ID', required: true }),
    start: Property.Number({ displayName: 'Start Index', required: false, defaultValue: 0 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { sectionId, start, limit } = context.propsValue as unknown as { sectionId: string; start?: number; limit?: number }
    const auth = context.auth as unknown as SchoologyAuth
    const params = new URLSearchParams()
    params.set('start', String(start ?? 0))
    params.set('limit', String(limit ?? 20))
    return schoologyRequest(auth, `/sections/${sectionId}/assignments?${params}`)
  },
})

const createAssignmentAction = createAction({
  name: 'create_assignment',
  displayName: 'Create Assignment',
  description: 'Create a new assignment in a course section',
  requireAuth: true,
  props: {
    sectionId: Property.ShortText({ displayName: 'Section ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', description: 'Due date in YYYY-MM-DD format', required: false }),
    maxPoints: Property.Number({ displayName: 'Max Points', required: false, defaultValue: 100 }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      defaultValue: 'assignment',
      options: {
        options: [
          { label: 'Assignment', value: 'assignment' },
          { label: 'Discussion', value: 'discussion' },
          { label: 'Assessment', value: 'assessment' },
        ],
      },
    }),
  },
  async run(context) {
    const { sectionId, title, description, dueDate, maxPoints, type } = context.propsValue as unknown as {
      sectionId: string; title: string; description?: string; dueDate?: string; maxPoints?: number; type?: string
    }
    const auth = context.auth as unknown as SchoologyAuth
    return schoologyRequest(auth, `/sections/${sectionId}/assignments`, 'POST', {
      title,
      ...(description && { description }),
      ...(dueDate && { due: dueDate }),
      max_points: maxPoints ?? 100,
      type: type ?? 'assignment',
    })
  },
})

const newAssignmentTrigger = createTrigger({
  name: 'new_assignment',
  displayName: 'New Assignment',
  description: 'Triggers when a new assignment is created in a section',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    sectionId: Property.ShortText({ displayName: 'Section ID', required: true }),
  },
  sampleData: {
    id: 12345,
    title: 'Week 3 Homework',
    description: 'Complete the exercises',
    due: '2025-02-01',
    max_points: 100,
    type: 'assignment',
  },
  async onEnable(context) {
    await context.store.put('knownAssignmentIds', [] as number[])
  },
  async onDisable(context) {
    await context.store.delete('knownAssignmentIds')
  },
  async run(context) {
    const { sectionId } = context.propsValue as unknown as { sectionId: string }
    const auth = context.auth as unknown as SchoologyAuth
    const knownIds = await context.store.get<number[]>('knownAssignmentIds') ?? []

    const result = await schoologyRequest(auth, `/sections/${sectionId}/assignments`) as {
      assignment?: Array<Record<string, unknown>>
    }
    const assignments = result.assignment ?? []

    const newAssignments = assignments.filter((a) => {
      const id = a.id as number
      return !knownIds.includes(id)
    })

    if (newAssignments.length > 0) {
      const allIds = assignments.map((a) => a.id as number)
      await context.store.put('knownAssignmentIds', allIds)
    }

    return newAssignments
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Schoology API',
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
    const auth = context.auth as unknown as SchoologyAuth
    return schoologyRequest(auth, path, method, body ?? undefined)
  },
})

export const schoology = createPiece({
  displayName: 'Schoology',
  description: 'Learning management system for K-12 schools and higher education',
  logoUrl: 'https://weavz.io/integrations/schoology.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Schoology API credentials (OAuth 1.0 consumer key and secret)',
    required: true,
    props: {
      consumerKey: Property.ShortText({
        displayName: 'Consumer Key',
        description: 'Your Schoology API consumer key',
        required: true,
      }),
      consumerSecret: PieceAuth.SecretText({
        displayName: 'Consumer Secret',
        description: 'Your Schoology API consumer secret',
        required: true,
      }),
    },
  }),
  actions: [listCoursesAction, listSectionsAction, listAssignmentsAction, createAssignmentAction, customApiCallAction],
  triggers: [newAssignmentTrigger],
})
