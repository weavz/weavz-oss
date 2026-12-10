import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Linear — Streamline issue tracking and project management
// ============================================================================

// --- Auth ---

const linearAuth = PieceAuth.OAuth2({
  displayName: 'Linear OAuth2',
  required: true,
  authUrl: 'https://linear.app/oauth/authorize',
  tokenUrl: 'https://api.linear.app/oauth/token',
  scope: ['read', 'write', 'issues:create', 'comments:create'],
})

// --- Helpers ---

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function linearGraphQL(token: string, query: string, variables?: Record<string, unknown>): Promise<any> {
  const response = await fetch('https://api.linear.app/graphql', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  })
  const json = await response.json() as any
  if (json.errors && json.errors.length > 0) {
    throw new Error(`Linear API error: ${JSON.stringify(json.errors)}`)
  }
  return json.data
}

async function linearPaginatedFetch(token: string, query: string, variables: Record<string, unknown>, dataPath: string, maxItems = 200): Promise<any[]> {
  const results: any[] = []
  let cursor: string | undefined
  while (results.length < maxItems) {
    const vars = { ...variables, first: 100, after: cursor }
    const data = await linearGraphQL(token, query, vars)
    const connection = data?.[dataPath]
    if (!connection) break
    const nodes = connection.nodes || []
    results.push(...nodes)
    if (!connection.pageInfo?.hasNextPage || !connection.pageInfo?.endCursor) break
    cursor = connection.pageInfo.endCursor
  }
  return results.slice(0, maxItems)
}

// --- Shared Dropdowns ---

const teamDropdown = Property.Dropdown({
  displayName: 'Team',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Linear first', options: [] }
    const data = await linearGraphQL(token, `{ teams { nodes { id name } } }`)
    const teams = data?.teams?.nodes || []
    return {
      disabled: false,
      options: teams.map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

const statusDropdown = Property.Dropdown({
  displayName: 'Status',
  required: false,
  refreshers: ['team'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const teamId = ctx?.input?.team as string
    if (!token || !teamId) return { disabled: true, placeholder: 'Select team first', options: [] }
    const data = await linearGraphQL(token, `query($id: String!) { team(id: $id) { states { nodes { id name type } } } }`, { id: teamId })
    const states = data?.team?.states?.nodes || []
    return {
      disabled: false,
      options: states.map((s: any) => ({ label: `${s.name} (${s.type})`, value: s.id })),
    }
  },
} as any)

const labelDropdown = Property.Dropdown({
  displayName: 'Label',
  required: false,
  refreshers: ['team'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const teamId = ctx?.input?.team as string
    if (!token || !teamId) return { disabled: true, placeholder: 'Select team first', options: [] }
    const data = await linearGraphQL(token, `query($id: String!) { team(id: $id) { labels { nodes { id name } } } }`, { id: teamId })
    const labels = data?.team?.labels?.nodes || []
    return {
      disabled: false,
      options: labels.map((l: any) => ({ label: l.name, value: l.id })),
    }
  },
} as any)

const assigneeDropdown = Property.Dropdown({
  displayName: 'Assignee',
  required: false,
  refreshers: ['team'],
  async options({ auth }: any, ctx: any) {
    const token = auth?.access_token
    const teamId = ctx?.input?.team as string
    if (!token || !teamId) return { disabled: true, placeholder: 'Select team first', options: [] }
    const data = await linearGraphQL(token, `query($id: String!) { team(id: $id) { members { nodes { id name displayName } } } }`, { id: teamId })
    const members = data?.team?.members?.nodes || []
    return {
      disabled: false,
      options: members.map((m: any) => ({ label: m.displayName || m.name, value: m.id })),
    }
  },
} as any)

const projectDropdown = Property.Dropdown({
  displayName: 'Project',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Linear first', options: [] }
    const data = await linearGraphQL(token, `{ projects(first: 100) { nodes { id name } } }`)
    const projects = data?.projects?.nodes || []
    return {
      disabled: false,
      options: projects.map((p: any) => ({ label: p.name, value: p.id })),
    }
  },
} as any)

// ============================================================================
// Actions — Issues (4)
// ============================================================================

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a new issue in Linear',
  requireAuth: true,
  props: {
    team: teamDropdown,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    description: Property.LongText({ displayName: 'Description', description: 'Markdown description', required: false }),
    assignee: assigneeDropdown,
    label: labelDropdown,
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'No priority', value: 0 },
        { label: 'Urgent', value: 1 },
        { label: 'High', value: 2 },
        { label: 'Medium', value: 3 },
        { label: 'Low', value: 4 },
      ] },
    }),
    status: statusDropdown,
    project: projectDropdown,
  },
  async run(context) {
    const token = getToken(context)
    const { team, title, description, assignee, label, priority, status, project } = context.propsValue as any
    const input: Record<string, unknown> = { teamId: team, title }
    if (description) input.description = description
    if (assignee) input.assigneeId = assignee
    if (label) input.labelIds = [label]
    if (priority !== undefined && priority !== null && priority !== '') input.priority = priority
    if (status) input.stateId = status
    if (project) input.projectId = project
    const data = await linearGraphQL(token,
      `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier title url } } }`,
      { input },
    )
    return data?.issueCreate
  },
})

const optionalTeamDropdown = Property.Dropdown({
  displayName: 'Team',
  description: 'Select team to enable assignee/status/label dropdowns',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const token = auth?.access_token
    if (!token) return { disabled: true, placeholder: 'Connect Linear first', options: [] }
    const data = await linearGraphQL(token, `{ teams { nodes { id name } } }`)
    const teams = data?.teams?.nodes || []
    return {
      disabled: false,
      options: teams.map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update an existing issue in Linear',
  requireAuth: true,
  props: {
    issue_id: Property.ShortText({ displayName: 'Issue ID', description: 'Linear issue ID like ENG-123 or UUID', required: true }),
    team: optionalTeamDropdown,
    title: Property.ShortText({ displayName: 'Title', required: false }),
    description: Property.LongText({ displayName: 'Description', description: 'Markdown description', required: false }),
    assignee_dropdown: assigneeDropdown,
    assignee: Property.ShortText({ displayName: 'Assignee ID', description: 'User ID to assign (use if not selecting from dropdown)', required: false }),
    status_dropdown: statusDropdown,
    status: Property.ShortText({ displayName: 'Status ID', description: 'Workflow state ID (use if not selecting from dropdown)', required: false }),
    label_dropdown: labelDropdown,
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'No priority', value: 0 },
        { label: 'Urgent', value: 1 },
        { label: 'High', value: 2 },
        { label: 'Medium', value: 3 },
        { label: 'Low', value: 4 },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { issue_id, title, description, assignee_dropdown, assignee, status_dropdown, status, label_dropdown, priority } = context.propsValue as any
    const assigneeId = assignee_dropdown || assignee
    const stateId = status_dropdown || status
    const labelId = label_dropdown
    const input: Record<string, unknown> = {}
    if (title !== undefined && title !== '') input.title = title
    if (description !== undefined && description !== '') input.description = description
    if (assigneeId) input.assigneeId = assigneeId
    if (stateId) input.stateId = stateId
    if (labelId) input.labelIds = [labelId]
    if (priority !== undefined && priority !== null && priority !== '') input.priority = priority
    const data = await linearGraphQL(token,
      `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier title url } } }`,
      { id: issue_id, input },
    )
    return data?.issueUpdate
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get details of a specific issue',
  requireAuth: true,
  props: {
    issue_id: Property.ShortText({ displayName: 'Issue ID', description: 'Linear issue ID like ENG-123 or UUID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { issue_id } = context.propsValue as any
    const data = await linearGraphQL(token,
      `query($id: String!) { issue(id: $id) { id identifier title description priority state { id name } assignee { id name } labels { nodes { id name } } project { id name } url createdAt updatedAt } }`,
      { id: issue_id },
    )
    return data?.issue
  },
})

const searchIssuesAction = createAction({
  name: 'search_issues',
  displayName: 'Search Issues',
  description: 'Search for issues in Linear',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search text', required: true }),
    team: optionalTeamDropdown,
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of results', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, team, limit } = context.propsValue as any
    const resultLimit = limit || 20
    const filter = team ? { team: { id: { eq: team } } } : undefined
    const data = await linearGraphQL(token,
      `query($query: String!, $first: Int!, $filter: IssueFilter) { issueSearch(query: $query, first: $first, filter: $filter) { nodes { id identifier title url state { name } assignee { name } } } }`,
      { query, first: resultLimit, filter },
    )
    return data?.issueSearch?.nodes || []
  },
})

// ============================================================================
// Actions — Comments (1)
// ============================================================================

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Add a comment to an issue',
  requireAuth: true,
  props: {
    issue_id: Property.ShortText({ displayName: 'Issue ID', description: 'Linear issue ID like ENG-123 or UUID', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', description: 'Comment body in markdown', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { issue_id, body } = context.propsValue as any
    const data = await linearGraphQL(token,
      `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id body url createdAt } } }`,
      { input: { issueId: issue_id, body } },
    )
    return data?.commentCreate
  },
})

// ============================================================================
// Actions — Projects (2)
// ============================================================================

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a new project in Linear',
  requireAuth: true,
  props: {
    team: optionalTeamDropdown,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [
        { label: 'Planned', value: 'planned' },
        { label: 'Started', value: 'started' },
        { label: 'Paused', value: 'paused' },
        { label: 'Completed', value: 'completed' },
        { label: 'Cancelled', value: 'cancelled' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { team, name, description, state } = context.propsValue as any
    const input: Record<string, unknown> = { name }
    if (description) input.description = description
    if (state) input.state = state
    if (team) input.teamIds = [team]
    const data = await linearGraphQL(token,
      `mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { id name url } } }`,
      { input },
    )
    return data?.projectCreate
  },
})

const updateProjectAction = createAction({
  name: 'update_project',
  displayName: 'Update Project',
  description: 'Update an existing project in Linear',
  requireAuth: true,
  props: {
    project: projectDropdown,
    project_id: Property.ShortText({ displayName: 'Project ID', description: 'Project ID (use if not selecting from dropdown)', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      options: { options: [
        { label: 'Planned', value: 'planned' },
        { label: 'Started', value: 'started' },
        { label: 'Paused', value: 'paused' },
        { label: 'Completed', value: 'completed' },
        { label: 'Cancelled', value: 'cancelled' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { project, project_id, name, description, state } = context.propsValue as any
    const resolvedProjectId = project || project_id
    if (!resolvedProjectId) throw new Error('Either project dropdown or project_id is required')
    const input: Record<string, unknown> = {}
    if (name !== undefined && name !== '') input.name = name
    if (description !== undefined && description !== '') input.description = description
    if (state) input.state = state
    const data = await linearGraphQL(token,
      `mutation($id: String!, $input: ProjectUpdateInput!) { projectUpdate(id: $id, input: $input) { success project { id name url } } }`,
      { id: resolvedProjectId, input },
    )
    return data?.projectUpdate
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom GraphQL API call to Linear',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GraphQL Query', description: 'GraphQL query string', required: true }),
    variables: Property.Json({ displayName: 'Variables', description: 'GraphQL variables as JSON', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, variables } = context.propsValue as any
    let parsedVars: Record<string, unknown> | undefined
    if (variables) {
      if (typeof variables === 'string') {
        try {
          parsedVars = JSON.parse(variables)
        } catch {
          throw new Error('Invalid JSON in variables')
        }
      } else {
        parsedVars = variables
      }
    }
    return linearGraphQL(token, query, parsedVars)
  },
})

// ============================================================================
// Triggers (3 — polling via GraphQL)
// ============================================================================

const newIssueTrigger = createTrigger({
  name: 'new_issue',
  displayName: 'New Issue',
  description: 'Triggers when a new issue is created in Linear',
  type: TriggerStrategy.POLLING,
  props: {
    team: optionalTeamDropdown,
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
    const { team } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const filter: Record<string, unknown> = { createdAt: { gte: lastPoll } }
    if (team) filter.team = { id: { eq: team } }

    const data = await linearGraphQL(token,
      `query($filter: IssueFilter) { issues(filter: $filter, first: 20, orderBy: createdAt) { nodes { id identifier title url state { name } assignee { name } createdAt } } }`,
      { filter },
    )
    await context.store.put('lastPoll', new Date().toISOString())

    const issues = data?.issues?.nodes || []
    return issues.filter((i: any) => new Date(i.createdAt) > new Date(lastPoll))
  },
})

const updatedIssueTrigger = createTrigger({
  name: 'updated_issue',
  displayName: 'Updated Issue',
  description: 'Triggers when an issue is updated in Linear',
  type: TriggerStrategy.POLLING,
  props: {
    team: optionalTeamDropdown,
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
    const { team } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const filter: Record<string, unknown> = { updatedAt: { gte: lastPoll } }
    if (team) filter.team = { id: { eq: team } }

    const data = await linearGraphQL(token,
      `query($filter: IssueFilter) { issues(filter: $filter, first: 20, orderBy: updatedAt) { nodes { id identifier title url state { name } assignee { name } updatedAt } } }`,
      { filter },
    )
    await context.store.put('lastPoll', new Date().toISOString())

    const issues = data?.issues?.nodes || []
    return issues.filter((i: any) => new Date(i.updatedAt) > new Date(lastPoll))
  },
})

const newCommentTrigger = createTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new comment is added in Linear',
  type: TriggerStrategy.POLLING,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const token = getToken(context)
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const data = await linearGraphQL(token,
      `query($filter: CommentFilter) { comments(filter: $filter, first: 20, orderBy: createdAt) { nodes { id body url issue { id identifier title } user { name } createdAt } } }`,
      { filter: { createdAt: { gte: lastPoll } } },
    )
    await context.store.put('lastPoll', new Date().toISOString())

    const comments = data?.comments?.nodes || []
    return comments.filter((c: any) => new Date(c.createdAt) > new Date(lastPoll))
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const linear = createPiece({
  displayName: 'Linear',
  description: 'Streamline issue tracking and project management with Linear',
  logoUrl: 'https://weavz.io/integrations/linear.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: linearAuth,
  actions: [
    createIssueAction,
    updateIssueAction,
    getIssueAction,
    searchIssuesAction,
    createCommentAction,
    createProjectAction,
    updateProjectAction,
    customApiCallAction,
  ],
  triggers: [
    newIssueTrigger,
    updatedIssueTrigger,
    newCommentTrigger,
  ],
})
