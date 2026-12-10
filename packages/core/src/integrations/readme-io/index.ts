import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://dash.readme.com/api/v1'

async function readmeRequest(auth: { username: string; password: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const credentials = btoa(`${auth.username}:${auth.password}`)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`ReadMe API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function getAuth(context: { auth: unknown }): { username: string; password: string } {
  const auth = context.auth as { username: string; password: string }
  return { username: auth.username, password: auth.password || '' }
}

// --- Actions ---

const createDocAction = createAction({
  name: 'create_doc',
  displayName: 'Create Doc',
  description: 'Create a new documentation page',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    category: Property.ShortText({ displayName: 'Category', description: 'Category ID or slug', required: true }),
    body: Property.LongText({ displayName: 'Body', description: 'Page content in Markdown', required: true }),
    hidden: Property.Checkbox({ displayName: 'Hidden', description: 'Hide the page from the sidebar', required: false, defaultValue: false }),
  },
  async run(context) {
    const { title, category, body: docBody, hidden } = context.propsValue as unknown as {
      title: string; category: string; body: string; hidden?: boolean
    }
    return readmeRequest(getAuth(context), '/docs', 'POST', {
      title,
      category,
      body: docBody,
      hidden: hidden ?? false,
    })
  },
})

const getDocAction = createAction({
  name: 'get_doc',
  displayName: 'Get Doc',
  description: 'Get a documentation page by slug',
  requireAuth: true,
  props: {
    slug: Property.ShortText({ displayName: 'Slug', required: true }),
  },
  async run(context) {
    const { slug } = context.propsValue as unknown as { slug: string }
    return readmeRequest(getAuth(context), `/docs/${slug}`)
  },
})

const listCategoriesAction = createAction({
  name: 'list_categories',
  displayName: 'List Categories',
  description: 'List all documentation categories',
  requireAuth: true,
  props: {},
  async run(context) {
    return readmeRequest(getAuth(context), '/categories')
  },
})

const getApiSpecAction = createAction({
  name: 'get_api_spec',
  displayName: 'Get API Specification',
  description: 'Get uploaded API specifications',
  requireAuth: true,
  props: {
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { perPage } = context.propsValue as unknown as { perPage?: number }
    return readmeRequest(getAuth(context), `/api-specification?perPage=${perPage ?? 10}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ReadMe API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /docs)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return readmeRequest(getAuth(context), path, method, body ?? undefined)
  },
})

// --- Triggers ---

const docUpdatedTrigger = createTrigger({
  name: 'doc_updated',
  displayName: 'Doc Updated',
  description: 'Triggers when a documentation page is updated',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: {
    event: 'doc_updated',
    doc: { slug: 'getting-started', title: 'Getting Started', updatedAt: '2025-01-15T10:00:00.000Z' },
  },
  async onEnable(context) {
    const res = await readmeRequest(getAuth(context), '/webhooks', 'POST', {
      url: context.webhookUrl,
      events: ['doc_updated'],
    })
    await context.store.put('webhookId', (res as { id: string }).id)
  },
  async onDisable(context) {
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try { await readmeRequest(getAuth(context), `/webhooks/${webhookId}`, 'DELETE') } catch {}
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const readmeIo = createPiece({
  displayName: 'ReadMe',
  description: 'API documentation platform with interactive developer hubs',
  logoUrl: 'https://weavz.io/integrations/readme-io.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Enter your ReadMe API key as the username (leave password empty)',
    required: true,
    username: {
      displayName: 'API Key',
      description: 'Your ReadMe API key',
    },
    password: {
      displayName: 'Password',
      description: 'Leave empty',
    },
  }),
  actions: [createDocAction, getDocAction, listCategoriesAction, getApiSpecAction, customApiCallAction],
  triggers: [docUpdatedTrigger],
})
