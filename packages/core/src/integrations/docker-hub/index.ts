import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://hub.docker.com/v2'

async function dockerHubRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Docker Hub API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listRepositoriesAction = createAction({
  name: 'list_repositories',
  displayName: 'List Repositories',
  description: 'List repositories for a Docker Hub namespace (user or organization)',
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', description: 'Docker Hub username or organization name', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { namespace, pageSize, page } = context.propsValue as unknown as { namespace: string; pageSize?: number; page?: number }
    const params = new URLSearchParams()
    if (pageSize) params.set('page_size', String(pageSize))
    if (page) params.set('page', String(page))
    const qs = params.toString() ? `?${params}` : ''
    return dockerHubRequest(context.auth as unknown as string, `/repositories/${encodeURIComponent(namespace)}/${qs}`)
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List tags for a Docker Hub repository',
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', description: 'Docker Hub username or organization name', required: true }),
    repository: Property.ShortText({ displayName: 'Repository', description: 'Repository name', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { namespace, repository, pageSize, page } = context.propsValue as unknown as {
      namespace: string; repository: string; pageSize?: number; page?: number
    }
    const params = new URLSearchParams()
    if (pageSize) params.set('page_size', String(pageSize))
    if (page) params.set('page', String(page))
    const qs = params.toString() ? `?${params}` : ''
    return dockerHubRequest(
      context.auth as unknown as string,
      `/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(repository)}/tags/${qs}`
    )
  },
})

const getTagAction = createAction({
  name: 'get_tag',
  displayName: 'Get Tag',
  description: 'Get details of a specific tag in a Docker Hub repository',
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', required: true }),
    repository: Property.ShortText({ displayName: 'Repository', required: true }),
    tag: Property.ShortText({ displayName: 'Tag Name', required: true }),
  },
  async run(context) {
    const { namespace, repository, tag } = context.propsValue as unknown as { namespace: string; repository: string; tag: string }
    return dockerHubRequest(
      context.auth as unknown as string,
      `/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(repository)}/tags/${encodeURIComponent(tag)}`
    )
  },
})

const searchImagesAction = createAction({
  name: 'search_images',
  displayName: 'Search Images',
  description: 'Search for images on Docker Hub',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { query, pageSize, page } = context.propsValue as unknown as { query: string; pageSize?: number; page?: number }
    const params = new URLSearchParams({ query })
    if (pageSize) params.set('page_size', String(pageSize))
    if (page) params.set('page', String(page))
    return dockerHubRequest(context.auth as unknown as string, `/search/repositories/?${params}`)
  },
})

const newTagTrigger = createTrigger({
  name: 'new_tag',
  displayName: 'New Tag',
  description: 'Triggers when a new tag is pushed to a Docker Hub repository',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', description: 'Docker Hub username or organization name', required: true }),
    repository: Property.ShortText({ displayName: 'Repository', description: 'Repository name', required: true }),
  },
  sampleData: {
    creator: 12345,
    id: 67890,
    images: [{ architecture: 'amd64', os: 'linux', size: 28456789 }],
    last_updated: '2025-01-15T10:30:00.000000Z',
    last_updater: 12345,
    name: 'v1.2.3',
    repository: 12345,
    full_size: 28456789,
    tag_status: 'active',
    tag_last_pushed: '2025-01-15T10:30:00.000000Z',
  },
  async onEnable(context) {
    // Store current timestamp as the baseline for polling
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = await context.store.get<string>('lastPoll')
    const { namespace, repository } = context.propsValue as unknown as { namespace: string; repository: string }
    const token = context.auth as unknown as string

    const response = await dockerHubRequest(
      token,
      `/repositories/${encodeURIComponent(namespace)}/${encodeURIComponent(repository)}/tags/?page_size=100&ordering=last_updated`
    ) as { results: Array<{ last_updated: string; [key: string]: unknown }> }

    const newTags = lastPoll
      ? response.results.filter((tag) => new Date(tag.last_updated) > new Date(lastPoll))
      : response.results

    if (newTags.length > 0) {
      await context.store.put('lastPoll', newTags[0].last_updated)
    } else {
      await context.store.put('lastPoll', new Date().toISOString())
    }

    return newTags
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Docker Hub API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /repositories/{namespace}/{repo}/tags/)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return dockerHubRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const dockerHub = createPiece({
  displayName: 'Docker Hub',
  description: 'Container image registry for storing and distributing Docker images',
  logoUrl: 'https://weavz.io/integrations/docker-hub.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Your Docker Hub personal access token (Bearer authentication)',
    required: true,
  }),
  actions: [listRepositoriesAction, listTagsAction, getTagAction, searchImagesAction, customApiCallAction],
  triggers: [newTagTrigger],
})
