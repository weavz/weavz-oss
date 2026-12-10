import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.buildkite.com/v2'

async function buildkiteRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Buildkite API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listBuildsAction = createAction({
  name: 'list_builds',
  displayName: 'List Builds',
  description: 'List builds for an organization, optionally filtered by pipeline',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    pipeline: Property.ShortText({ displayName: 'Pipeline Slug', description: 'Filter by pipeline slug', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State', required: false,
      options: { options: [
        { label: 'Running', value: 'running' }, { label: 'Scheduled', value: 'scheduled' },
        { label: 'Passed', value: 'passed' }, { label: 'Failed', value: 'failed' },
        { label: 'Blocked', value: 'blocked' }, { label: 'Canceled', value: 'canceled' },
        { label: 'Canceling', value: 'canceling' }, { label: 'Skipped', value: 'skipped' },
        { label: 'Not Run', value: 'not_run' }, { label: 'Finished', value: 'finished' },
      ] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { organization, pipeline, state, page, perPage } = context.propsValue as unknown as {
      organization: string; pipeline?: string; state?: string; page?: number; perPage?: number
    }
    const params = new URLSearchParams()
    if (state) params.set('state', state)
    if (page) params.set('page', String(page))
    if (perPage) params.set('per_page', String(perPage))
    const query = params.toString() ? `?${params}` : ''
    const basePath = pipeline
      ? `/organizations/${encodeURIComponent(organization)}/pipelines/${encodeURIComponent(pipeline)}/builds`
      : `/organizations/${encodeURIComponent(organization)}/builds`
    return buildkiteRequest(context.auth as unknown as string, `${basePath}${query}`)
  },
})

const getBuildAction = createAction({
  name: 'get_build',
  displayName: 'Get Build',
  description: 'Get details of a specific build',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    pipeline: Property.ShortText({ displayName: 'Pipeline Slug', required: true }),
    buildNumber: Property.Number({ displayName: 'Build Number', required: true }),
  },
  async run(context) {
    const { organization, pipeline, buildNumber } = context.propsValue as unknown as {
      organization: string; pipeline: string; buildNumber: number
    }
    return buildkiteRequest(
      context.auth as unknown as string,
      `/organizations/${encodeURIComponent(organization)}/pipelines/${encodeURIComponent(pipeline)}/builds/${buildNumber}`,
    )
  },
})

const createBuildAction = createAction({
  name: 'create_build',
  displayName: 'Create Build',
  description: 'Create a new build for a pipeline',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    pipeline: Property.ShortText({ displayName: 'Pipeline Slug', required: true }),
    commit: Property.ShortText({ displayName: 'Commit', description: 'The commit SHA to build (use HEAD for latest)', required: true, defaultValue: 'HEAD' }),
    branch: Property.ShortText({ displayName: 'Branch', description: 'The branch to build', required: true, defaultValue: 'main' }),
    message: Property.ShortText({ displayName: 'Message', description: 'Build message', required: false }),
    env: Property.Json({ displayName: 'Environment Variables', description: 'Key-value pairs of environment variables', required: false }),
  },
  async run(context) {
    const { organization, pipeline, commit, branch, message, env } = context.propsValue as unknown as {
      organization: string; pipeline: string; commit: string; branch: string; message?: string; env?: Record<string, unknown>
    }
    const body: Record<string, unknown> = { commit, branch }
    if (message) body.message = message
    if (env) body.env = env
    return buildkiteRequest(
      context.auth as unknown as string,
      `/organizations/${encodeURIComponent(organization)}/pipelines/${encodeURIComponent(pipeline)}/builds`,
      'POST',
      body,
    )
  },
})

const listPipelinesAction = createAction({
  name: 'list_pipelines',
  displayName: 'List Pipelines',
  description: 'List pipelines for an organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const { organization, page, perPage } = context.propsValue as unknown as { organization: string; page?: number; perPage?: number }
    const params = new URLSearchParams()
    if (page) params.set('page', String(page))
    if (perPage) params.set('per_page', String(perPage))
    const query = params.toString() ? `?${params}` : ''
    return buildkiteRequest(context.auth as unknown as string, `/organizations/${encodeURIComponent(organization)}/pipelines${query}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Buildkite API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /organizations/my-org/pipelines)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return buildkiteRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

const buildFinishedTrigger = createTrigger({
  name: 'build_finished',
  displayName: 'Build Finished',
  description: 'Triggers when a build finishes via Buildkite webhook (build.finished event)',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization Slug', required: true }),
  },
  sampleData: {
    event: 'build.finished',
    build: {
      id: 'build-id-123',
      number: 42,
      state: 'passed',
      branch: 'main',
      message: 'Fix tests',
      url: 'https://api.buildkite.com/v2/organizations/my-org/pipelines/my-pipeline/builds/42',
    },
  },
  async onEnable(context) {
    const { organization } = context.propsValue as unknown as { organization: string }
    const result = await buildkiteRequest(
      context.auth as unknown as string,
      `/organizations/${encodeURIComponent(organization)}/webhook-subscriptions`,
      'POST',
      {
        url: context.webhookUrl,
        events: ['build.finished'],
      },
    ) as { id: string }
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const { organization } = context.propsValue as unknown as { organization: string }
    const webhookId = (await context.store.get('webhookId')) as string | null
    if (webhookId) {
      try {
        await buildkiteRequest(
          context.auth as unknown as string,
          `/organizations/${encodeURIComponent(organization)}/webhook-subscriptions/${webhookId}`,
          'DELETE',
        )
      } catch {
        // Ignore cleanup errors
      }
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const buildkite = createPiece({
  displayName: 'Buildkite',
  description: 'CI/CD platform for running fast, secure, and scalable pipelines',
  logoUrl: 'https://weavz.io/integrations/buildkite.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Access Token',
    description: 'Your Buildkite API access token',
    required: true,
  }),
  actions: [listBuildsAction, getBuildAction, createBuildAction, listPipelinesAction, customApiCallAction],
  triggers: [buildFinishedTrigger],
})
