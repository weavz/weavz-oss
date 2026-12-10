import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.bitbucket.org/2.0'

async function bitbucketRequest(auth: { username: string; password: string }, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${btoa(`${auth.username}:${auth.password}`)}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Bitbucket API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listRepositoriesAction = createAction({
  name: 'list_repositories',
  displayName: 'List Repositories',
  description: 'List repositories for a workspace',
  requireAuth: true,
  props: {
    workspace: Property.ShortText({ displayName: 'Workspace', description: 'Workspace slug or UUID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { workspace, page } = context.propsValue as unknown as { workspace: string; page?: number }
    return bitbucketRequest(context.auth as unknown as { username: string; password: string }, `/repositories/${workspace}?page=${page ?? 1}`)
  },
})

const getRepositoryAction = createAction({
  name: 'get_repository',
  displayName: 'Get Repository',
  description: 'Get a specific repository',
  requireAuth: true,
  props: {
    workspace: Property.ShortText({ displayName: 'Workspace', required: true }),
    repoSlug: Property.ShortText({ displayName: 'Repository Slug', required: true }),
  },
  async run(context) {
    const { workspace, repoSlug } = context.propsValue as unknown as { workspace: string; repoSlug: string }
    return bitbucketRequest(context.auth as unknown as { username: string; password: string }, `/repositories/${workspace}/${repoSlug}`)
  },
})

const listPullRequestsAction = createAction({
  name: 'list_pull_requests',
  displayName: 'List Pull Requests',
  description: 'List pull requests for a repository',
  requireAuth: true,
  props: {
    workspace: Property.ShortText({ displayName: 'Workspace', required: true }),
    repoSlug: Property.ShortText({ displayName: 'Repository Slug', required: true }),
    state: Property.StaticDropdown({
      displayName: 'State', required: false,
      options: { options: [
        { label: 'Open', value: 'OPEN' },
        { label: 'Merged', value: 'MERGED' },
        { label: 'Declined', value: 'DECLINED' },
        { label: 'Superseded', value: 'SUPERSEDED' },
      ] },
    }),
  },
  async run(context) {
    const { workspace, repoSlug, state } = context.propsValue as unknown as { workspace: string; repoSlug: string; state?: string }
    const params = state ? `?state=${state}` : ''
    return bitbucketRequest(context.auth as unknown as { username: string; password: string }, `/repositories/${workspace}/${repoSlug}/pullrequests${params}`)
  },
})

const createPullRequestAction = createAction({
  name: 'create_pull_request',
  displayName: 'Create Pull Request',
  description: 'Create a new pull request',
  requireAuth: true,
  props: {
    workspace: Property.ShortText({ displayName: 'Workspace', required: true }),
    repoSlug: Property.ShortText({ displayName: 'Repository Slug', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    sourceBranch: Property.ShortText({ displayName: 'Source Branch', required: true }),
    destinationBranch: Property.ShortText({ displayName: 'Destination Branch', required: true, defaultValue: 'main' }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { workspace, repoSlug, title, sourceBranch, destinationBranch, description } = context.propsValue as unknown as {
      workspace: string; repoSlug: string; title: string; sourceBranch: string; destinationBranch: string; description?: string
    }
    return bitbucketRequest(context.auth as unknown as { username: string; password: string }, `/repositories/${workspace}/${repoSlug}/pullrequests`, 'POST', {
      title,
      source: { branch: { name: sourceBranch } },
      destination: { branch: { name: destinationBranch } },
      ...(description && { description }),
    })
  },
})

const listCommitsAction = createAction({
  name: 'list_commits',
  displayName: 'List Commits',
  description: 'List commits for a repository',
  requireAuth: true,
  props: {
    workspace: Property.ShortText({ displayName: 'Workspace', required: true }),
    repoSlug: Property.ShortText({ displayName: 'Repository Slug', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { workspace, repoSlug, page } = context.propsValue as unknown as { workspace: string; repoSlug: string; page?: number }
    return bitbucketRequest(context.auth as unknown as { username: string; password: string }, `/repositories/${workspace}/${repoSlug}/commits?page=${page ?? 1}`)
  },
})

export const bitbucket = createPiece({
  displayName: 'Bitbucket',
  description: 'Git-based source code repository hosting service',
  logoUrl: 'https://cdn.activepieces.com/pieces/bitbucket.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.BasicAuth({
    displayName: 'Authentication',
    description: 'Use your Bitbucket username and an App Password',
    required: true,
    username: { displayName: 'Username', description: 'Your Bitbucket username' },
    password: { displayName: 'App Password', description: 'Your Bitbucket App Password' },
  }),
  actions: [listRepositoriesAction, getRepositoryAction, listPullRequestsAction, createPullRequestAction, listCommitsAction],
  triggers: [],
})
