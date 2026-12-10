import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// GitHub — Build, ship, and maintain software
// ============================================================================

// --- Auth ---

const githubAuth = PieceAuth.OAuth2({
  displayName: 'GitHub OAuth2',
  required: true,
  authUrl: 'https://github.com/login/oauth/authorize',
  tokenUrl: 'https://github.com/login/oauth/access_token',
  scope: ['repo', 'admin:repo_hook', 'admin:org'],
})

// --- Helpers ---

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function githubRequest(token: string, path: string, method = 'GET', body?: unknown, extraHeaders?: Record<string, string>): Promise<any> {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Weavz/1.0',
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`GitHub API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

/** Capped pagination for repo-scoped dropdowns (max 200 items) */
async function githubPaginatedFetch(token: string, path: string, extraParams: Record<string, string> = {}): Promise<any[]> {
  const MAX_PAGES = 2
  const PER_PAGE = 100
  const results: any[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page), ...extraParams })
    const sep = path.includes('?') ? '&' : '?'
    const data = await githubRequest(token, `${path}${sep}${params}`)
    const items = Array.isArray(data) ? data : []
    results.push(...items)
    if (items.length < PER_PAGE) break
  }
  return results
}

function splitRepo(fullName: string): { owner: string; repo: string } {
  const [owner, repo] = fullName.split('/')
  return { owner, repo }
}

// --- Shared Dropdowns ---

const repositoryDropdown = Property.Dropdown({
  displayName: 'Repository',
  required: true,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect GitHub first', options: [] }

    const searchValue = ctx?.searchValue

    if (searchValue && searchValue.length >= 2) {
      // GitHub Search API — instant results for any repo
      const resp = await githubRequest(token,
        `/search/repositories?q=${encodeURIComponent(searchValue)}+in:name&per_page=30&sort=updated`)
      return {
        disabled: false,
        options: (resp.items || []).map((r: any) => ({ label: r.full_name, value: r.full_name })),
      }
    }

    // Default: 30 most recently updated repos (1 API call)
    const repos = await githubRequest(token, '/user/repos?sort=updated&per_page=30')
    return {
      disabled: false,
      options: (Array.isArray(repos) ? repos : []).map((r: any) => ({ label: r.full_name, value: r.full_name })),
    }
  },
} as any)

const issueDropdown = Property.Dropdown({
  displayName: 'Issue Number',
  required: true,
  refreshers: ['repository'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const repository = ctx?.input?.repository as string
    if (!token || !repository) return { disabled: true, placeholder: 'Select repository first', options: [] }
    const { owner, repo } = splitRepo(repository)
    const issues = await githubPaginatedFetch(token, `/repos/${owner}/${repo}/issues`, { state: 'all', sort: 'updated' })
    return {
      disabled: false,
      options: issues.map((i: any) => ({ label: `#${i.number} - ${i.title}`, value: i.number })),
    }
  },
} as any)

const branchDropdown = Property.Dropdown({
  displayName: 'Branch',
  required: true,
  refreshers: ['repository'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const repository = ctx?.input?.repository as string
    if (!token || !repository) return { disabled: true, placeholder: 'Select repository first', options: [] }
    const { owner, repo } = splitRepo(repository)
    const branches = await githubPaginatedFetch(token, `/repos/${owner}/${repo}/branches`)
    return {
      disabled: false,
      options: branches.map((b: any) => ({ label: b.name, value: b.name })),
    }
  },
} as any)

const labelDropdown = Property.Dropdown({
  displayName: 'Labels',
  required: false,
  refreshers: ['repository'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const repository = ctx?.input?.repository as string
    if (!token || !repository) return { disabled: true, placeholder: 'Select repository first', options: [] }
    const { owner, repo } = splitRepo(repository)
    const labels = await githubPaginatedFetch(token, `/repos/${owner}/${repo}/labels`)
    return {
      disabled: false,
      options: labels.map((l: any) => ({ label: l.name, value: l.name })),
    }
  },
} as any)

const assigneeDropdown = Property.Dropdown({
  displayName: 'Assignees',
  required: false,
  refreshers: ['repository'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const repository = ctx?.input?.repository as string
    if (!token || !repository) return { disabled: true, placeholder: 'Select repository first', options: [] }
    const { owner, repo } = splitRepo(repository)
    const assignees = await githubPaginatedFetch(token, `/repos/${owner}/${repo}/assignees`)
    return {
      disabled: false,
      options: assignees.map((a: any) => ({ label: a.login, value: a.login })),
    }
  },
} as any)

const milestoneDropdown = Property.Dropdown({
  displayName: 'Milestone',
  required: false,
  refreshers: ['repository'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const repository = ctx?.input?.repository as string
    if (!token || !repository) return { disabled: true, placeholder: 'Select repository first', options: [] }
    const { owner, repo } = splitRepo(repository)
    const milestones = await githubPaginatedFetch(token, `/repos/${owner}/${repo}/milestones`)
    return {
      disabled: false,
      options: milestones.map((m: any) => ({ label: m.title, value: m.number })),
    }
  },
} as any)

// ============================================================================
// Actions — Repositories (7)
// ============================================================================

const getRepositoryAction = createAction({
  name: 'get_repository',
  displayName: 'Get Repository',
  description: 'Get information about a GitHub repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { repository } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    return githubRequest(token, `/repos/${owner}/${repo}`)
  },
})

const createRepositoryAction = createAction({
  name: 'create_repository',
  displayName: 'Create Repository',
  description: 'Create a new GitHub repository',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Repository Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    private: Property.Checkbox({ displayName: 'Private', required: false, defaultValue: false }),
    auto_init: Property.Checkbox({ displayName: 'Initialize with README', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { name, description, private: isPrivate, auto_init } = context.propsValue as any
    const body: Record<string, unknown> = { name }
    if (description) body.description = description
    if (isPrivate !== undefined) body.private = isPrivate
    if (auto_init !== undefined) body.auto_init = auto_init
    return githubRequest(token, '/user/repos', 'POST', body)
  },
})

const forkRepositoryAction = createAction({
  name: 'fork_repository',
  displayName: 'Fork Repository',
  description: 'Fork a GitHub repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    organization: Property.ShortText({ displayName: 'Organization', description: 'Organization to fork into (optional, defaults to your user)', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, organization } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const body: Record<string, unknown> = {}
    if (organization) body.organization = organization
    return githubRequest(token, `/repos/${owner}/${repo}/forks`, 'POST', body)
  },
})

const searchRepositoriesAction = createAction({
  name: 'search_repositories',
  displayName: 'Search Repositories',
  description: 'Search for GitHub repositories',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: [
        { label: 'Stars', value: 'stars' },
        { label: 'Forks', value: 'forks' },
        { label: 'Help Wanted Issues', value: 'help-wanted-issues' },
        { label: 'Updated', value: 'updated' },
      ] },
    }),
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, sort, per_page } = context.propsValue as any
    const params = new URLSearchParams({ q: query, per_page: String(per_page ?? 30) })
    if (sort) params.set('sort', sort)
    return githubRequest(token, `/search/repositories?${params}`)
  },
})

const listCommitsAction = createAction({
  name: 'list_commits',
  displayName: 'List Commits',
  description: 'List commits in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    sha: Property.ShortText({ displayName: 'Branch/SHA', description: 'Branch name or commit SHA', required: false }),
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, sha, per_page } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const params = new URLSearchParams({ per_page: String(per_page ?? 30) })
    if (sha) params.set('sha', sha)
    return githubRequest(token, `/repos/${owner}/${repo}/commits?${params}`)
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List tags in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, per_page } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const params = new URLSearchParams({ per_page: String(per_page ?? 30) })
    return githubRequest(token, `/repos/${owner}/${repo}/tags?${params}`)
  },
})

const createTagAction = createAction({
  name: 'create_tag',
  displayName: 'Create Tag',
  description: 'Create an annotated tag in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    tag: Property.ShortText({ displayName: 'Tag Name', description: 'e.g. v1.0.0', required: true }),
    message: Property.LongText({ displayName: 'Tag Message', required: true }),
    sha: Property.ShortText({ displayName: 'Commit SHA', description: 'Commit SHA to tag', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, tag, message, sha } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    // Step 1: Create the annotated tag object
    const tagObj = await githubRequest(token, `/repos/${owner}/${repo}/git/tags`, 'POST', {
      tag,
      message,
      object: sha,
      type: 'commit',
    })
    // Step 2: Create the reference pointing to the tag
    await githubRequest(token, `/repos/${owner}/${repo}/git/refs`, 'POST', {
      ref: `refs/tags/${tag}`,
      sha: tagObj.sha,
    })
    return tagObj
  },
})

// ============================================================================
// Actions — Branches (3)
// ============================================================================

const createBranchAction = createAction({
  name: 'create_branch',
  displayName: 'Create Branch',
  description: 'Create a new branch in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    source_branch: branchDropdown,
    new_branch_name: Property.ShortText({ displayName: 'New Branch Name', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, source_branch, new_branch_name } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    // Get the SHA of the source branch
    const ref = await githubRequest(token, `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(source_branch)}`)
    const sha = ref.object.sha
    // Create the new branch
    return githubRequest(token, `/repos/${owner}/${repo}/git/refs`, 'POST', {
      ref: `refs/heads/${new_branch_name}`,
      sha,
    })
  },
})

const listBranchesAction = createAction({
  name: 'list_branches',
  displayName: 'List Branches',
  description: 'List branches in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, per_page } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const params = new URLSearchParams({ per_page: String(per_page ?? 30) })
    return githubRequest(token, `/repos/${owner}/${repo}/branches?${params}`)
  },
})

const deleteBranchAction = createAction({
  name: 'delete_branch',
  displayName: 'Delete Branch',
  description: 'Delete a branch from a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    branch: branchDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { repository, branch } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    return githubRequest(token, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, 'DELETE')
  },
})

// ============================================================================
// Actions — File Operations (2)
// ============================================================================

const getFileContentsAction = createAction({
  name: 'get_file_contents',
  displayName: 'Get File Contents',
  description: 'Get the contents of a file in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    path: Property.ShortText({ displayName: 'File Path', required: true }),
    ref: Property.ShortText({ displayName: 'Branch/Ref', description: 'Branch or commit ref', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, path, ref } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const params = ref ? `?ref=${encodeURIComponent(ref)}` : ''
    return githubRequest(token, `/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}${params}`)
  },
})

const createOrUpdateFileAction = createAction({
  name: 'create_or_update_file',
  displayName: 'Create or Update File',
  description: 'Create or update a file in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    path: Property.ShortText({ displayName: 'File Path', required: true }),
    message: Property.ShortText({ displayName: 'Commit Message', required: true }),
    content: Property.LongText({ displayName: 'File Content', description: 'File content (will be base64 encoded)', required: true }),
    branch: Property.ShortText({ displayName: 'Branch', required: false }),
    sha: Property.ShortText({ displayName: 'File SHA', description: 'Required for updates, the blob SHA of the file being replaced', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, path, message, content, branch, sha } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    // Base64 encode content (CF Workers compatible — no Buffer)
    const encoded = btoa(unescape(encodeURIComponent(content)))
    const body: Record<string, unknown> = { message, content: encoded }
    if (branch) body.branch = branch
    if (sha) body.sha = sha
    return githubRequest(token, `/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}`, 'PUT', body)
  },
})

// ============================================================================
// Actions — Issues (7)
// ============================================================================

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a new issue in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated label names', required: false }),
    assignees: Property.ShortText({ displayName: 'Assignees', description: 'Comma-separated GitHub usernames', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, title, body, labels, assignees } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const payload: Record<string, unknown> = { title }
    if (body) payload.body = body
    if (labels) payload.labels = labels.split(',').map((l: string) => l.trim())
    if (assignees) payload.assignees = assignees.split(',').map((a: string) => a.trim())
    return githubRequest(token, `/repos/${owner}/${repo}/issues`, 'POST', payload)
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get a specific issue by number',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    issue_number: Property.Number({ displayName: 'Issue Number', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, issue_number } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    return githubRequest(token, `/repos/${owner}/${repo}/issues/${issue_number}`)
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List issues in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'open',
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
        { label: 'All', value: 'all' },
      ] },
    }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated label names to filter by', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'created',
      options: { options: [
        { label: 'Created', value: 'created' },
        { label: 'Updated', value: 'updated' },
        { label: 'Comments', value: 'comments' },
      ] },
    }),
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, state, labels, sort, per_page } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const params = new URLSearchParams({ per_page: String(per_page ?? 30) })
    if (state) params.set('state', state)
    if (labels) params.set('labels', labels)
    if (sort) params.set('sort', sort)
    return githubRequest(token, `/repos/${owner}/${repo}/issues?${params}`)
  },
})

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update an existing issue',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    issue_number: Property.Number({ displayName: 'Issue Number', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated label names', required: false }),
    assignees: Property.ShortText({ displayName: 'Assignees', description: 'Comma-separated GitHub usernames', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, issue_number, title, body, state, labels, assignees } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const payload: Record<string, unknown> = {}
    if (title !== undefined && title !== '') payload.title = title
    if (body !== undefined && body !== '') payload.body = body
    if (state) payload.state = state
    if (labels !== undefined && labels !== '') payload.labels = labels.split(',').map((l: string) => l.trim())
    if (assignees !== undefined && assignees !== '') payload.assignees = assignees.split(',').map((a: string) => a.trim())
    return githubRequest(token, `/repos/${owner}/${repo}/issues/${issue_number}`, 'PATCH', payload)
  },
})

const addCommentToIssueAction = createAction({
  name: 'add_comment_to_issue',
  displayName: 'Add Comment to Issue',
  description: 'Add a comment to an issue or pull request',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    issue_number: Property.Number({ displayName: 'Issue Number', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, issue_number, body } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    return githubRequest(token, `/repos/${owner}/${repo}/issues/${issue_number}/comments`, 'POST', { body })
  },
})

const lockIssueAction = createAction({
  name: 'lock_issue',
  displayName: 'Lock Issue',
  description: 'Lock an issue to restrict conversation',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    issue_number: Property.Number({ displayName: 'Issue Number', required: true }),
    lock_reason: Property.StaticDropdown({
      displayName: 'Lock Reason',
      required: false,
      options: { options: [
        { label: 'Off Topic', value: 'off-topic' },
        { label: 'Too Heated', value: 'too heated' },
        { label: 'Resolved', value: 'resolved' },
        { label: 'Spam', value: 'spam' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, issue_number, lock_reason } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const body: Record<string, unknown> = {}
    if (lock_reason) body.lock_reason = lock_reason
    return githubRequest(token, `/repos/${owner}/${repo}/issues/${issue_number}/lock`, 'PUT', body)
  },
})

const searchIssuesAction = createAction({
  name: 'search_issues',
  displayName: 'Search Issues',
  description: 'Search for issues and pull requests across GitHub',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: { options: [
        { label: 'Comments', value: 'comments' },
        { label: 'Reactions', value: 'reactions' },
        { label: 'Reactions +1', value: 'reactions-+1' },
        { label: 'Reactions -1', value: 'reactions--1' },
        { label: 'Reactions Smile', value: 'reactions-smile' },
        { label: 'Reactions Thinking Face', value: 'reactions-thinking_face' },
        { label: 'Reactions Heart', value: 'reactions-heart' },
        { label: 'Reactions Tada', value: 'reactions-tada' },
        { label: 'Interactions', value: 'interactions' },
        { label: 'Created', value: 'created' },
        { label: 'Updated', value: 'updated' },
      ] },
    }),
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, sort, per_page } = context.propsValue as any
    const params = new URLSearchParams({ q: query, per_page: String(per_page ?? 30) })
    if (sort) params.set('sort', sort)
    return githubRequest(token, `/search/issues?${params}`)
  },
})

// ============================================================================
// Actions — Pull Requests (6)
// ============================================================================

const createPullRequestAction = createAction({
  name: 'create_pull_request',
  displayName: 'Create Pull Request',
  description: 'Create a new pull request',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    head: Property.ShortText({ displayName: 'Head Branch', description: 'Branch containing changes', required: true }),
    base: Property.ShortText({ displayName: 'Base Branch', description: 'Branch to merge into', required: true }),
    draft: Property.Checkbox({ displayName: 'Draft', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, title, body, head, base, draft } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const payload: Record<string, unknown> = { title, head, base }
    if (body) payload.body = body
    if (draft !== undefined) payload.draft = draft
    return githubRequest(token, `/repos/${owner}/${repo}/pulls`, 'POST', payload)
  },
})

const getPullRequestAction = createAction({
  name: 'get_pull_request',
  displayName: 'Get Pull Request',
  description: 'Get a specific pull request by number',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    pull_number: Property.Number({ displayName: 'Pull Request Number', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, pull_number } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    return githubRequest(token, `/repos/${owner}/${repo}/pulls/${pull_number}`)
  },
})

const listPullRequestsAction = createAction({
  name: 'list_pull_requests',
  displayName: 'List Pull Requests',
  description: 'List pull requests in a repository',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'open',
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
        { label: 'All', value: 'all' },
      ] },
    }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'created',
      options: { options: [
        { label: 'Created', value: 'created' },
        { label: 'Updated', value: 'updated' },
        { label: 'Popularity', value: 'popularity' },
        { label: 'Long Running', value: 'long-running' },
      ] },
    }),
    per_page: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, state, sort, per_page } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const params = new URLSearchParams({ per_page: String(per_page ?? 30) })
    if (state) params.set('state', state)
    if (sort) params.set('sort', sort)
    return githubRequest(token, `/repos/${owner}/${repo}/pulls?${params}`)
  },
})

const mergePullRequestAction = createAction({
  name: 'merge_pull_request',
  displayName: 'Merge Pull Request',
  description: 'Merge a pull request',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    pull_number: Property.Number({ displayName: 'Pull Request Number', required: true }),
    merge_method: Property.StaticDropdown({
      displayName: 'Merge Method',
      required: false,
      defaultValue: 'merge',
      options: { options: [
        { label: 'Merge', value: 'merge' },
        { label: 'Squash', value: 'squash' },
        { label: 'Rebase', value: 'rebase' },
      ] },
    }),
    commit_title: Property.ShortText({ displayName: 'Commit Title', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, pull_number, merge_method, commit_title } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const body: Record<string, unknown> = {}
    if (merge_method) body.merge_method = merge_method
    if (commit_title) body.commit_title = commit_title
    return githubRequest(token, `/repos/${owner}/${repo}/pulls/${pull_number}/merge`, 'PUT', body)
  },
})

const updatePullRequestAction = createAction({
  name: 'update_pull_request',
  displayName: 'Update Pull Request',
  description: 'Update an existing pull request',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    pull_number: Property.Number({ displayName: 'Pull Request Number', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    body: Property.LongText({ displayName: 'Body', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Closed', value: 'closed' },
      ] },
    }),
    base: Property.ShortText({ displayName: 'Base Branch', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, pull_number, title, body, state, base } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const payload: Record<string, unknown> = {}
    if (title !== undefined && title !== '') payload.title = title
    if (body !== undefined && body !== '') payload.body = body
    if (state) payload.state = state
    if (base !== undefined && base !== '') payload.base = base
    return githubRequest(token, `/repos/${owner}/${repo}/pulls/${pull_number}`, 'PATCH', payload)
  },
})

const createPullRequestReviewAction = createAction({
  name: 'create_pull_request_review',
  displayName: 'Create Pull Request Review',
  description: 'Create a review on a pull request',
  requireAuth: true,
  props: {
    repository: repositoryDropdown,
    pull_number: Property.Number({ displayName: 'Pull Request Number', required: true }),
    event: Property.StaticDropdown({
      displayName: 'Review Event',
      required: true,
      options: { options: [
        { label: 'Approve', value: 'APPROVE' },
        { label: 'Request Changes', value: 'REQUEST_CHANGES' },
        { label: 'Comment', value: 'COMMENT' },
      ] },
    }),
    body: Property.LongText({ displayName: 'Review Body', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { repository, pull_number, event, body } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const payload: Record<string, unknown> = { event }
    if (body) payload.body = body
    return githubRequest(token, `/repos/${owner}/${repo}/pulls/${pull_number}/reviews`, 'POST', payload)
  },
})

// ============================================================================
// Actions — Users (1)
// ============================================================================

const getAuthenticatedUserAction = createAction({
  name: 'get_authenticated_user',
  displayName: 'Get Authenticated User',
  description: 'Get the currently authenticated GitHub user',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = getToken(context)
    return githubRequest(token, '/user')
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the GitHub API',
  requireAuth: true,
  props: {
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
    path: Property.ShortText({ displayName: 'API Path', description: 'API path starting with / (e.g. /repos/owner/repo)', required: true }),
    body: Property.LongText({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.LongText({ displayName: 'Query Parameters', description: 'JSON query parameters', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { method, path, body, query_params } = context.propsValue as any
    let fullPath = path as string
    if (query_params) {
      try {
        const parsed = JSON.parse(query_params)
        const params = new URLSearchParams(parsed)
        fullPath += (fullPath.includes('?') ? '&' : '?') + params.toString()
      } catch {
        throw new Error('Invalid JSON in query parameters')
      }
    }
    let parsedBody: unknown
    if (body && method !== 'GET') {
      try {
        parsedBody = JSON.parse(body)
      } catch {
        throw new Error('Invalid JSON in request body')
      }
    }
    return githubRequest(token, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (5 — polling)
// ============================================================================

const newIssueTrigger = createTrigger({
  name: 'new_issue',
  displayName: 'New Issue',
  description: 'Triggers when a new issue is created',
  type: TriggerStrategy.POLLING,
  props: {
    repository: repositoryDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { repository } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const issues = await githubRequest(token, `/repos/${owner}/${repo}/issues?state=all&sort=created&direction=desc&per_page=10&since=${lastPoll}`)
    await context.store.put('lastPoll', new Date().toISOString())

    // Filter to only truly new issues (not PRs, which also appear in /issues)
    return (Array.isArray(issues) ? issues : [])
      .filter((i: any) => !i.pull_request && new Date(i.created_at) > new Date(lastPoll))
  },
})

const newPullRequestTrigger = createTrigger({
  name: 'new_pull_request',
  displayName: 'New Pull Request',
  description: 'Triggers when a new pull request is created',
  type: TriggerStrategy.POLLING,
  props: {
    repository: repositoryDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { repository } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const pulls = await githubRequest(token, `/repos/${owner}/${repo}/pulls?state=all&sort=created&direction=desc&per_page=10`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(pulls) ? pulls : [])
      .filter((p: any) => new Date(p.created_at) > new Date(lastPoll))
  },
})

const newStarTrigger = createTrigger({
  name: 'new_star',
  displayName: 'New Star',
  description: 'Triggers when someone stars the repository',
  type: TriggerStrategy.POLLING,
  props: {
    repository: repositoryDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { repository } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    // Stargazers with timestamps require special Accept header
    const stargazers = await githubRequest(
      token,
      `/repos/${owner}/${repo}/stargazers?per_page=30`,
      'GET',
      undefined,
      { 'Accept': 'application/vnd.github.star+json' },
    )
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(stargazers) ? stargazers : [])
      .filter((s: any) => s.starred_at && new Date(s.starred_at) > new Date(lastPoll))
  },
})

const newReleaseTrigger = createTrigger({
  name: 'new_release',
  displayName: 'New Release',
  description: 'Triggers when a new release is published',
  type: TriggerStrategy.POLLING,
  props: {
    repository: repositoryDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { repository } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const releases = await githubRequest(token, `/repos/${owner}/${repo}/releases?per_page=10`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(releases) ? releases : [])
      .filter((r: any) => new Date(r.created_at) > new Date(lastPoll))
  },
})

const newCommitTrigger = createTrigger({
  name: 'new_commit',
  displayName: 'New Commit',
  description: 'Triggers when a new commit is pushed',
  type: TriggerStrategy.POLLING,
  props: {
    repository: repositoryDropdown,
    branch: Property.ShortText({ displayName: 'Branch', description: 'Branch to watch (optional, defaults to default branch)', required: false }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const { repository, branch } = context.propsValue as any
    const { owner, repo } = splitRepo(repository)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const params = new URLSearchParams({ per_page: '10', since: lastPoll })
    if (branch) params.set('sha', branch)
    const commits = await githubRequest(token, `/repos/${owner}/${repo}/commits?${params}`)
    await context.store.put('lastPoll', new Date().toISOString())

    return (Array.isArray(commits) ? commits : [])
      .filter((c: any) => {
        const commitDate = c.commit?.committer?.date || c.commit?.author?.date
        return commitDate && new Date(commitDate) > new Date(lastPoll)
      })
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const github = createPiece({
  displayName: 'GitHub',
  description: 'Build, ship, and maintain software with GitHub',
  logoUrl: 'https://weavz.io/integrations/github.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: githubAuth,
  actions: [
    getRepositoryAction,
    createRepositoryAction,
    forkRepositoryAction,
    searchRepositoriesAction,
    listCommitsAction,
    listTagsAction,
    createTagAction,
    createBranchAction,
    listBranchesAction,
    deleteBranchAction,
    getFileContentsAction,
    createOrUpdateFileAction,
    createIssueAction,
    getIssueAction,
    listIssuesAction,
    updateIssueAction,
    addCommentToIssueAction,
    lockIssueAction,
    searchIssuesAction,
    createPullRequestAction,
    getPullRequestAction,
    listPullRequestsAction,
    mergePullRequestAction,
    updatePullRequestAction,
    createPullRequestReviewAction,
    getAuthenticatedUserAction,
    customApiCallAction,
  ],
  triggers: [
    newIssueTrigger,
    newPullRequestTrigger,
    newStarTrigger,
    newReleaseTrigger,
    newCommitTrigger,
  ],
})
