import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://www.instapaper.com/api'

function basicAuth(auth: { username: string; password: string }): string {
  return `Basic ${btoa(`${auth.username}:${auth.password}`)}`
}

async function instapaperRequest(auth: { username: string; password: string }, path: string, body?: Record<string, string | undefined>): Promise<any> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(body ?? {})) {
    if (value !== undefined && value !== '') params.set(key, value)
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(auth),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Instapaper API error (${response.status}): ${text}`)
  return text ? { status: response.status, body: text } : { status: response.status }
}

const authenticate = createAction({
  name: 'authenticate',
  displayName: 'Authenticate',
  description: 'Validate Instapaper Simple API credentials.',
  requireAuth: true,
  props: {},
  async run(context) {
    return instapaperRequest(context.auth as { username: string; password: string }, '/authenticate')
  },
})

const addUrl = createAction({
  name: 'add_url',
  displayName: 'Add URL',
  description: 'Add a URL to Instapaper using the official Simple API.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    selection: Property.LongText({ displayName: 'Selection', description: 'Optional highlighted text.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; title?: string; selection?: string }
    return instapaperRequest(context.auth as { username: string; password: string }, '/add', props)
  },
})

export const instapaper = createPiece({
  displayName: 'Instapaper',
  description: 'Add saved links to Instapaper through the official Simple API.',
  logoUrl: 'https://weavz.io/integrations/instapaper.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.BasicAuth({
    displayName: 'Instapaper Credentials',
    description: 'Instapaper username and password for the Simple API.',
    username: { displayName: 'Username' },
    password: { displayName: 'Password' },
    required: true,
  }),
  actions: [authenticate, addUrl],
  triggers: [],
})
