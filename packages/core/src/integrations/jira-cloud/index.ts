import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Jira Cloud — Plan, track, and manage agile projects
// ============================================================================

// --- Auth ---

const jiraCloudAuth = PieceAuth.CustomAuth({
  displayName: 'Jira Cloud Authentication',
  required: true,
  props: {
    instanceUrl: Property.ShortText({
      displayName: 'Instance URL',
      description: 'Your Jira instance URL, e.g. https://yoursite.atlassian.net',
      required: true,
    }),
    email: Property.ShortText({
      displayName: 'Email',
      description: 'Your Atlassian email',
      required: true,
    }),
    apiToken: PieceAuth.SecretText({
      displayName: 'API Token',
      description: 'Your Atlassian API token from https://id.atlassian.com/manage-profile/security/api-tokens',
      required: true,
    }),
  },
})

// --- Helpers ---

function getAuth(context: { auth: unknown }): { instanceUrl: string; email: string; apiToken: string; baseUrl: string; token: string } {
  const auth = context.auth as { instanceUrl: string; email: string; apiToken: string }
  const instanceUrl = auth.instanceUrl.replace(/\/$/, '')
  return {
    ...auth,
    instanceUrl,
    baseUrl: `${instanceUrl}/rest/api/3`,
    token: btoa(`${auth.email}:${auth.apiToken}`),
  }
}

async function jiraRequest(baseUrl: string, token: string, path: string, method = 'GET', body?: unknown, extraHeaders?: Record<string, string>): Promise<any> {
  const url = `${baseUrl}${path}`
  const res = await fetch(url, {
    method,
    headers: {
      'Authorization': `Basic ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'Weavz/1.0',
      ...extraHeaders,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (res.status === 204) return { success: true }
  const data = await res.json()
  if (!res.ok) throw new Error(`Jira API error (${res.status}): ${JSON.stringify(data)}`)
  return data
}

async function jiraPaginatedFetch(baseUrl: string, token: string, path: string, dataKey: string, maxItems = 200): Promise<any[]> {
  const MAX_RESULTS = 100
  const results: any[] = []
  let startAt = 0
  while (results.length < maxItems) {
    const sep = path.includes('?') ? '&' : '?'
    const data = await jiraRequest(baseUrl, token, `${path}${sep}startAt=${startAt}&maxResults=${MAX_RESULTS}`)
    const items = Array.isArray(data) ? data : (data[dataKey] || data.values || [])
    results.push(...items)
    if (items.length < MAX_RESULTS || (data.total !== undefined && startAt + items.length >= data.total)) break
    startAt += items.length
  }
  return results.slice(0, maxItems)
}

function formatJiraDate(isoDate: string): string {
  const d = new Date(isoDate)
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function buildAdfText(text: string): object {
  return {
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  }
}

// --- Shared Dropdowns ---

const projectDropdown = Property.Dropdown({
  displayName: 'Project',
  required: true,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    if (!a?.instanceUrl || !a?.email || !a?.apiToken) return { disabled: true, placeholder: 'Connect Jira first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    const searchValue = ctx?.searchValue
    let queryPath: string
    if (searchValue && searchValue.length >= 2) {
      queryPath = `/project/search?query=${encodeURIComponent(searchValue)}&maxResults=30&orderBy=name`
    } else {
      queryPath = '/project/search?maxResults=30&orderBy=name'
    }
    const data = await jiraRequest(baseUrl, token, queryPath)
    const projects = data.values || []
    return {
      disabled: false,
      options: projects.map((p: any) => ({ label: `${p.key} - ${p.name}`, value: p.id })),
    }
  },
} as any)

const issueTypeDropdown = Property.Dropdown({
  displayName: 'Issue Type',
  required: true,
  refreshers: ['project'],
  async options({ auth }: any, ctx: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    const projectId = ctx?.input?.project as string
    if (!a?.instanceUrl || !a?.email || !a?.apiToken || !projectId) return { disabled: true, placeholder: 'Select project first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    const issueTypes = await jiraRequest(baseUrl, token, `/issuetype/project?projectId=${projectId}`)
    return {
      disabled: false,
      options: (Array.isArray(issueTypes) ? issueTypes : []).map((t: any) => ({ label: t.name, value: t.id })),
    }
  },
} as any)

const statusDropdown = Property.Dropdown({
  displayName: 'Status',
  required: false,
  refreshers: ['project'],
  async options({ auth }: any, ctx: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    const projectId = ctx?.input?.project as string
    if (!a?.instanceUrl || !a?.email || !a?.apiToken || !projectId) return { disabled: true, placeholder: 'Select project first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    const data = await jiraRequest(baseUrl, token, `/project/${projectId}/statuses`)
    const seen = new Set<string>()
    const statuses: { label: string; value: string }[] = []
    for (const issueType of (Array.isArray(data) ? data : [])) {
      for (const status of (issueType.statuses || [])) {
        if (!seen.has(status.id)) {
          seen.add(status.id)
          statuses.push({ label: status.name, value: status.id })
        }
      }
    }
    return { disabled: false, options: statuses }
  },
} as any)

const userDropdown = Property.Dropdown({
  displayName: 'Assignee',
  required: false,
  refreshers: ['project'],
  async options({ auth }: any, ctx: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    const projectId = ctx?.input?.project as string
    if (!a?.instanceUrl || !a?.email || !a?.apiToken || !projectId) return { disabled: true, placeholder: 'Select project first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    // Get project key first
    const project = await jiraRequest(baseUrl, token, `/project/${projectId}`)
    const projectKey = project.key
    const users = await jiraRequest(baseUrl, token, `/user/assignable/search?project=${projectKey}&maxResults=100`)
    return {
      disabled: false,
      options: (Array.isArray(users) ? users : []).map((u: any) => ({ label: u.displayName, value: u.accountId })),
    }
  },
} as any)

const priorityDropdown = Property.Dropdown({
  displayName: 'Priority',
  required: false,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    if (!a?.instanceUrl || !a?.email || !a?.apiToken) return { disabled: true, placeholder: 'Connect Jira first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    const priorities = await jiraRequest(baseUrl, token, '/priority')
    return {
      disabled: false,
      options: (Array.isArray(priorities) ? priorities : []).map((p: any) => ({ label: p.name, value: p.id })),
    }
  },
} as any)

const optionalProjectDropdown = Property.Dropdown({
  displayName: 'Project',
  description: 'Select a project to enable assignee and status dropdowns',
  required: false,
  refreshOnSearch: true,
  refreshers: [],
  async options({ auth }: any, ctx: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    if (!a?.instanceUrl || !a?.email || !a?.apiToken) return { disabled: true, placeholder: 'Connect Jira first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    const searchValue = ctx?.searchValue
    let queryPath: string
    if (searchValue && searchValue.length >= 2) {
      queryPath = `/project/search?query=${encodeURIComponent(searchValue)}&maxResults=30&orderBy=name`
    } else {
      queryPath = '/project/search?maxResults=30&orderBy=name'
    }
    const data = await jiraRequest(baseUrl, token, queryPath)
    const projects = data.values || []
    return {
      disabled: false,
      options: projects.map((p: any) => ({ label: `${p.key} - ${p.name}`, value: p.id })),
    }
  },
} as any)

const issueLinkTypeDropdown = Property.Dropdown({
  displayName: 'Link Type',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    const a = auth as { instanceUrl: string; email: string; apiToken: string } | undefined
    if (!a?.instanceUrl || !a?.email || !a?.apiToken) return { disabled: true, placeholder: 'Connect Jira first', options: [] }
    const instanceUrl = a.instanceUrl.replace(/\/$/, '')
    const baseUrl = `${instanceUrl}/rest/api/3`
    const token = btoa(`${a.email}:${a.apiToken}`)

    const data = await jiraRequest(baseUrl, token, '/issueLinkType')
    const linkTypes = data.issueLinkTypes || []
    return {
      disabled: false,
      options: linkTypes.map((t: any) => ({ label: `${t.name} (${t.inward} / ${t.outward})`, value: t.id })),
    }
  },
} as any)

// ============================================================================
// Actions — Issues (6)
// ============================================================================

const createIssueAction = createAction({
  name: 'create_issue',
  displayName: 'Create Issue',
  description: 'Create a new issue in a Jira project',
  requireAuth: true,
  props: {
    project: projectDropdown,
    issue_type: issueTypeDropdown,
    summary: Property.ShortText({ displayName: 'Summary', required: true }),
    description: Property.LongText({ displayName: 'Description', description: 'Issue description in Jira text format', required: false }),
    assignee: userDropdown,
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated labels', required: false }),
    priority: priorityDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { project, issue_type, summary, description, assignee, labels, priority } = context.propsValue as any
    const fields: Record<string, unknown> = {
      project: { id: project },
      issuetype: { id: issue_type },
      summary,
    }
    if (description) fields.description = buildAdfText(description)
    if (assignee) fields.assignee = { accountId: assignee }
    if (labels) fields.labels = labels.split(',').map((l: string) => l.trim()).filter(Boolean)
    if (priority) fields.priority = { id: priority }
    return jiraRequest(baseUrl, token, '/issue', 'POST', { fields })
  },
})

const getIssueAction = createAction({
  name: 'get_issue',
  displayName: 'Get Issue',
  description: 'Get a specific issue by key or ID',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123 or issue ID', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key } = context.propsValue as any
    return jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}?expand=renderedFields`)
  },
})

const updateIssueAction = createAction({
  name: 'update_issue',
  displayName: 'Update Issue',
  description: 'Update an existing issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123 or issue ID', required: true }),
    summary: Property.ShortText({ displayName: 'Summary', required: false }),
    description: Property.LongText({ displayName: 'Description', description: 'Issue description in Jira text format', required: false }),
    project: optionalProjectDropdown,
    assignee_dropdown: userDropdown,
    assignee: Property.ShortText({ displayName: 'Assignee Account ID', description: 'Atlassian account ID. Use find_user to look up. Ignored if assignee dropdown is set.', required: false }),
    status_dropdown: statusDropdown,
    status: Property.ShortText({ displayName: 'Status Name', description: 'Transition to this status by name. Ignored if status dropdown is set.', required: false }),
    labels: Property.ShortText({ displayName: 'Labels', description: 'Comma-separated labels (replaces existing)', required: false }),
    priority: priorityDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, summary, description, assignee_dropdown, assignee, status_dropdown, status, labels, priority } = context.propsValue as any

    const assigneeId = assignee_dropdown || assignee
    const statusValue = status_dropdown || status

    // Update fields
    const fields: Record<string, unknown> = {}
    if (summary !== undefined && summary !== '') fields.summary = summary
    if (description !== undefined && description !== '') fields.description = buildAdfText(description)
    if (assigneeId !== undefined && assigneeId !== '') fields.assignee = { accountId: assigneeId }
    if (labels !== undefined && labels !== '') fields.labels = labels.split(',').map((l: string) => l.trim()).filter(Boolean)
    if (priority) fields.priority = { id: priority }

    let result: any = { success: true }
    if (Object.keys(fields).length > 0) {
      result = await jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}`, 'PUT', { fields })
    }

    // Handle status transition separately
    if (statusValue !== undefined && statusValue !== '') {
      const transitions = await jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/transitions`)
      // status_dropdown provides a status ID, status text provides a name — try both matching strategies
      const matchingTransition = (transitions.transitions || []).find((t: any) =>
        t.to?.id === statusValue ||
        t.name.toLowerCase() === statusValue.toLowerCase() ||
        t.to?.name?.toLowerCase() === statusValue.toLowerCase()
      )
      if (matchingTransition) {
        await jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/transitions`, 'POST', {
          transition: { id: matchingTransition.id },
        })
      } else {
        const available = (transitions.transitions || []).map((t: any) => `${t.name} (→ ${t.to?.name})`).join(', ')
        throw new Error(`No transition found for status "${statusValue}". Available transitions: ${available}`)
      }
    }

    return result
  },
})

const searchIssuesAction = createAction({
  name: 'search_issues',
  displayName: 'Search Issues (JQL)',
  description: 'Search for issues using JQL',
  requireAuth: true,
  props: {
    jql: Property.ShortText({ displayName: 'JQL Query', description: 'JQL query, e.g. project=PROJ AND status="In Progress"', required: true }),
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { jql, max_results } = context.propsValue as any
    return jiraRequest(baseUrl, token, '/search', 'POST', {
      jql,
      maxResults: max_results ?? 50,
      fields: ['summary', 'status', 'assignee', 'priority', 'created', 'updated'],
    })
  },
})

const listIssuesAction = createAction({
  name: 'list_issues',
  displayName: 'List Issues',
  description: 'List issues in a project with optional status filter',
  requireAuth: true,
  props: {
    project: projectDropdown,
    status: statusDropdown,
    max_results: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { project, status, max_results } = context.propsValue as any

    // Get project key from project ID
    const projectData = await jiraRequest(baseUrl, token, `/project/${project}`)
    let jql = `project=${projectData.key}`
    if (status) {
      // Get status name from ID
      const statuses = await jiraRequest(baseUrl, token, `/project/${project}/statuses`)
      let statusName = status
      for (const issueType of (Array.isArray(statuses) ? statuses : [])) {
        const found = (issueType.statuses || []).find((s: any) => s.id === status)
        if (found) { statusName = found.name; break }
      }
      jql += ` AND status="${statusName}"`
    }

    return jiraRequest(baseUrl, token, '/search', 'POST', {
      jql,
      maxResults: max_results ?? 50,
      fields: ['summary', 'status', 'assignee', 'priority', 'created', 'updated'],
    })
  },
})

const assignIssueAction = createAction({
  name: 'assign_issue',
  displayName: 'Assign Issue',
  description: 'Assign an issue to a user',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
    project: optionalProjectDropdown,
    assignee_dropdown: userDropdown,
    account_id: Property.ShortText({ displayName: 'Account ID', description: 'Atlassian account ID of the assignee. Ignored if assignee dropdown is set.', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, assignee_dropdown, account_id } = context.propsValue as any
    const accountId = assignee_dropdown || account_id
    if (!accountId) throw new Error('Either select an assignee from the dropdown or provide an Account ID')
    return jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/assignee`, 'PUT', { accountId })
  },
})

// ============================================================================
// Actions — Comments (4)
// ============================================================================

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to an issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', description: 'Comment body in markdown or plain text', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, body } = context.propsValue as any
    return jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/comment`, 'POST', {
      body: buildAdfText(body),
    })
  },
})

const updateCommentAction = createAction({
  name: 'update_comment',
  displayName: 'Update Comment',
  description: 'Update an existing comment on an issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
    comment_id: Property.ShortText({ displayName: 'Comment ID', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, comment_id, body } = context.propsValue as any
    return jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/comment/${comment_id}`, 'PUT', {
      body: buildAdfText(body),
    })
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List all comments on an issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key } = context.propsValue as any
    const data = await jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/comment?orderBy=created&maxResults=100`)
    return data.comments || []
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a comment from an issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
    comment_id: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, comment_id } = context.propsValue as any
    return jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}/comment/${comment_id}`, 'DELETE')
  },
})

// ============================================================================
// Actions — Links & Attachments (4)
// ============================================================================

const linkIssuesAction = createAction({
  name: 'link_issues',
  displayName: 'Link Issues',
  description: 'Create a link between two issues',
  requireAuth: true,
  props: {
    inward_issue: Property.ShortText({ displayName: 'Inward Issue', description: 'Issue key that is the inward side, e.g. PROJ-123', required: true }),
    outward_issue: Property.ShortText({ displayName: 'Outward Issue', description: 'Issue key that is the outward side', required: true }),
    link_type: issueLinkTypeDropdown,
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { inward_issue, outward_issue, link_type } = context.propsValue as any
    return jiraRequest(baseUrl, token, '/issueLink', 'POST', {
      type: { id: link_type },
      inwardIssue: { key: inward_issue },
      outwardIssue: { key: outward_issue },
    })
  },
})

const addAttachmentAction = createAction({
  name: 'add_attachment',
  displayName: 'Add Attachment',
  description: 'Attach a file to an issue from a URL',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
    url: Property.ShortText({ displayName: 'File URL', description: 'URL of the file to attach', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, url, filename } = context.propsValue as any

    // Download the file
    const fileRes = await fetch(url)
    if (!fileRes.ok) throw new Error(`Failed to download file from ${url}: ${fileRes.status}`)
    const blob = await fileRes.blob()

    // Upload as multipart
    const formData = new FormData()
    formData.append('file', blob, filename)

    const attachUrl = `${baseUrl}/issue/${encodeURIComponent(issue_key)}/attachments`
    const res = await fetch(attachUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${token}`,
        'X-Atlassian-Token': 'no-check',
        'User-Agent': 'Weavz/1.0',
      },
      body: formData,
    })
    const data = await res.json()
    if (!res.ok) throw new Error(`Jira API error (${res.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const getAttachmentsAction = createAction({
  name: 'get_attachments',
  displayName: 'Get Attachments',
  description: 'Get all attachments on an issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key } = context.propsValue as any
    const data = await jiraRequest(baseUrl, token, `/issue/${encodeURIComponent(issue_key)}?fields=attachment`)
    return data.fields?.attachment || []
  },
})

const addWatcherAction = createAction({
  name: 'add_watcher',
  displayName: 'Add Watcher',
  description: 'Add a watcher to an issue',
  requireAuth: true,
  props: {
    issue_key: Property.ShortText({ displayName: 'Issue Key', description: 'Issue key like PROJ-123', required: true }),
    account_id: Property.ShortText({ displayName: 'Account ID', description: 'Atlassian account ID', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { issue_key, account_id } = context.propsValue as any
    // Jira expects just a quoted string as the body for watchers
    const url = `${baseUrl}/issue/${encodeURIComponent(issue_key)}/watchers`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': 'Weavz/1.0',
      },
      body: JSON.stringify(account_id),
    })
    if (res.status === 204) return { success: true }
    const data = await res.json()
    if (!res.ok) throw new Error(`Jira API error (${res.status}): ${JSON.stringify(data)}`)
    return data
  },
})

// ============================================================================
// Actions — Users (1)
// ============================================================================

const findUserAction = createAction({
  name: 'find_user',
  displayName: 'Find User',
  description: 'Search for a Jira user by email or display name',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search by email or display name', required: true }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { query } = context.propsValue as any
    return jiraRequest(baseUrl, token, `/user/search?query=${encodeURIComponent(query)}&maxResults=20`)
  },
})

// ============================================================================
// Actions — Escape Hatch (1)
// ============================================================================

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Jira API',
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
    path: Property.ShortText({ displayName: 'API Path', description: 'API path relative to /rest/api/3, e.g. /issue/PROJ-123', required: true }),
    body: Property.LongText({ displayName: 'Request Body', description: 'JSON request body', required: false }),
    query_params: Property.LongText({ displayName: 'Query Parameters', description: 'JSON query parameters', required: false }),
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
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
    return jiraRequest(baseUrl, token, fullPath, method, parsedBody)
  },
})

// ============================================================================
// Triggers (3 — polling via JQL)
// ============================================================================

const newIssueTrigger = createTrigger({
  name: 'new_issue',
  displayName: 'New Issue',
  description: 'Triggers when a new issue is created in a project',
  type: TriggerStrategy.POLLING,
  props: {
    project: projectDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { project } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    // Get project key from ID
    const projectData = await jiraRequest(baseUrl, token, `/project/${project}`)
    const jql = `project=${projectData.key} AND created >= "${formatJiraDate(lastPoll)}" ORDER BY created DESC`
    const data = await jiraRequest(baseUrl, token, '/search', 'POST', {
      jql,
      maxResults: 20,
      fields: ['summary', 'status', 'assignee', 'priority', 'created', 'updated'],
    })
    await context.store.put('lastPoll', new Date().toISOString())

    return (data.issues || []).filter((i: any) => new Date(i.fields?.created) > new Date(lastPoll))
  },
})

const updatedIssueTrigger = createTrigger({
  name: 'updated_issue',
  displayName: 'Updated Issue',
  description: 'Triggers when an issue is updated in a project',
  type: TriggerStrategy.POLLING,
  props: {
    project: projectDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { project } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    const projectData = await jiraRequest(baseUrl, token, `/project/${project}`)
    const jql = `project=${projectData.key} AND updated >= "${formatJiraDate(lastPoll)}" ORDER BY updated DESC`
    const data = await jiraRequest(baseUrl, token, '/search', 'POST', {
      jql,
      maxResults: 20,
      fields: ['summary', 'status', 'assignee', 'priority', 'created', 'updated'],
    })
    await context.store.put('lastPoll', new Date().toISOString())

    return (data.issues || []).filter((i: any) => new Date(i.fields?.updated) > new Date(lastPoll))
  },
})

const newCommentTrigger = createTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new comment is added to an issue in a project',
  type: TriggerStrategy.POLLING,
  props: {
    project: projectDropdown,
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { baseUrl, token } = getAuth(context)
    const { project } = context.propsValue as any
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()

    // Search for recently updated issues (comments cause updates)
    const projectData = await jiraRequest(baseUrl, token, `/project/${project}`)
    const jql = `project=${projectData.key} AND updatedDate >= "${formatJiraDate(lastPoll)}" ORDER BY updated DESC`
    const data = await jiraRequest(baseUrl, token, '/search', 'POST', {
      jql,
      maxResults: 20,
      fields: ['key'],
    })

    const newComments: any[] = []
    const lastPollDate = new Date(lastPoll)

    for (const issue of (data.issues || [])) {
      const commentsData = await jiraRequest(baseUrl, token, `/issue/${issue.key}/comment?orderBy=-created&maxResults=10`)
      for (const comment of (commentsData.comments || [])) {
        if (new Date(comment.created) > lastPollDate) {
          newComments.push({ issue: { key: issue.key, id: issue.id }, comment })
        }
      }
    }

    await context.store.put('lastPoll', new Date().toISOString())
    return newComments
  },
})

// ============================================================================
// Piece Export
// ============================================================================

export const jiraCloud = createPiece({
  displayName: 'Jira Cloud',
  description: 'Plan, track, and manage agile projects with Jira Cloud',
  logoUrl: 'https://weavz.io/integrations/jira-cloud.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: jiraCloudAuth,
  actions: [
    createIssueAction,
    getIssueAction,
    updateIssueAction,
    searchIssuesAction,
    listIssuesAction,
    assignIssueAction,
    addCommentAction,
    updateCommentAction,
    listCommentsAction,
    deleteCommentAction,
    linkIssuesAction,
    addAttachmentAction,
    getAttachmentsAction,
    addWatcherAction,
    findUserAction,
    customApiCallAction,
  ],
  triggers: [
    newIssueTrigger,
    updatedIssueTrigger,
    newCommentTrigger,
  ],
})
